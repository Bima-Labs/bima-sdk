/**
 * `@bima-labs/vaults-sdk/viem`: optional executor for viem WalletClients.
 *
 * This is the only entry point that accepts a wallet client. It never signs on its own: every
 * transaction goes through the wallet (which prompts the user), after the plan is validated and
 * each step (or the whole batch) is simulated.
 *
 * @packageDocumentation
 */
import {
  BimaError,
  BimaErrorCode,
  type BimaVaultsClient,
  CHAINS,
  type ChainId,
  DEFAULT_CONFIRMATIONS,
  escrowAbi,
  getInternals,
  type RevertDetails,
  toBimaError,
  type TxPlan,
  type TxStep,
  vaultAbi,
} from "@bima-labs/vaults-sdk";
import {
  type Account,
  type Chain,
  type Hash,
  parseEventLogs,
  type PublicClient,
  type ReplacementReturnType,
  type TransactionReceipt,
  type Transport,
  type WalletClient,
} from "viem";
import {
  getCapabilities,
  getChainId,
  sendCalls,
  sendTransaction,
  switchChain,
  waitForCallsStatus,
} from "viem/actions";

export type ExecuteMode = "auto" | "sequential" | "batch";

export interface ExecutePlanOptions {
  client: BimaVaultsClient;
  walletClient: WalletClient<Transport, Chain | undefined, Account | undefined>;
  plan: TxPlan;
  /**
   * `auto` (default): EIP-5792 atomic batch when the wallet supports it on the chain AND the whole
   * plan simulates as `success`; otherwise sequential. `batch` requires both. `sequential` never batches.
   */
  mode?: ExecuteMode;
  /** Confirmations to wait for, as a number or per chain. Defaults: 1/2/3/1/1 (1/8453/56/143/10143). */
  confirmations?: number | Partial<Record<ChainId, number>>;
  /** Called after each confirmed transaction. `index` counts transactions sent, from 0. */
  onStep?: (index: number, hash: Hash, receipt: TransactionReceipt) => void;
  /** Send even if the per-step simulation reverts. Default false. */
  force?: boolean;
  /** Override the public client used for simulation, receipts and block time. */
  publicClient?: PublicClient;
  /**
   * How long to wait for each confirmation before failing with `CONFIRMATION_TIMEOUT`
   * (the transaction may still land: never resend on timeout). Default 180 s per transaction,
   * 600 s for an EIP-5792 batch.
   */
  receiptTimeoutMs?: number;
}

export interface ExecutePlanResult {
  hashes: Hash[];
  result: { sharesOut?: bigint; loanOut?: bigint; sharesReturned?: bigint; collateralOut?: bigint };
  mode: "batch" | "sequential";
  /** The last plan executed (differs from the input when it was rebuilt from fresh state). */
  finalPlan: TxPlan;
}

const MAX_TRANSACTIONS = 8;
const RECEIPT_TIMEOUT_MS = 180_000;
const BATCH_TIMEOUT_MS = 600_000;

/** What has happened on-chain so far; attached to any error thrown mid-execution. */
interface Progress {
  /** Confirmed, successful transactions. */
  sentHashes: Hash[];
  /** Sent and not yet confirmed (a tx hash or an EIP-5792 batch id). */
  pendingHash?: string;
}

function withProgress(err: BimaError, progress: Progress): BimaError {
  if (progress.sentHashes.length === 0 && progress.pendingHash === undefined) return err;
  const base = (err.details ?? {}) as Record<string, unknown>;
  return new BimaError(err.code, err.message, {
    details: {
      ...base,
      sentHashes: [...progress.sentHashes],
      ...(progress.pendingHash !== undefined && base.pendingHash === undefined
        ? { pendingHash: progress.pendingHash }
        : {}),
    },
    cause: err.cause ?? err,
  });
}

function safeOnStep(o: ExecutePlanOptions, i: number, hash: Hash, r: TransactionReceipt): void {
  try {
    o.onStep?.(i, hash, r);
  } catch {
    // A throwing progress callback must not abort a half-executed plan.
  }
}

function sameAddr(a?: string, b?: string): boolean {
  return !!a && !!b && a.toLowerCase() === b.toLowerCase();
}

function confirmationsFor(chainId: ChainId, c: ExecutePlanOptions["confirmations"]): number {
  if (typeof c === "number") return c;
  return c?.[chainId] ?? DEFAULT_CONFIRMATIONS[chainId] ?? 1;
}

async function ensureWallet(o: ExecutePlanOptions): Promise<Account> {
  const { walletClient, plan } = o;
  const account = walletClient.account;
  if (!account) {
    throw new BimaError(BimaErrorCode.WALLET_NOT_CONNECTED, "The wallet client has no account", {
      details: { plan: plan.account },
    });
  }
  if (!sameAddr(account.address, plan.account)) {
    throw new BimaError(
      BimaErrorCode.WALLET_ACCOUNT_MISMATCH,
      `Wallet account ${account.address} does not match the plan account ${plan.account}`,
      { details: { wallet: account.address, plan: plan.account } },
    );
  }
  const current = walletClient.chain?.id ?? (await getChainId(walletClient).catch(() => undefined));
  if (current !== plan.chainId) {
    try {
      await switchChain(walletClient, { id: plan.chainId });
    } catch (e) {
      const err = toBimaError(e);
      if (err.code === BimaErrorCode.USER_REJECTED) throw err;
      throw new BimaError(
        BimaErrorCode.CHAIN_NOT_ENABLED,
        `Wallet is on chain ${current ?? "unknown"} and could not switch to ${plan.chainId}`,
        { details: { walletChainId: current, chainId: plan.chainId }, cause: e },
      );
    }
  }
  return account;
}

async function supportsAtomicBatch(o: ExecutePlanOptions, account: Account): Promise<boolean> {
  try {
    const caps = (await getCapabilities(o.walletClient, { account })) as unknown as Record<
      number,
      { atomic?: { status?: string }; atomicBatch?: { supported?: boolean } } | undefined
    >;
    const c = caps?.[o.plan.chainId];
    return (
      c?.atomic?.status === "supported" ||
      c?.atomic?.status === "ready" ||
      c?.atomicBatch?.supported === true
    );
  } catch {
    return false; // wallet_getCapabilities not implemented
  }
}

function parseResult(
  plan: TxPlan,
  receipts: readonly TransactionReceipt[],
  vault: { vault: string; escrow: string } | undefined,
): ExecutePlanResult["result"] {
  const out: ExecutePlanResult["result"] = {};
  const logs = receipts.flatMap((r) => r.logs);
  const add = (k: keyof ExecutePlanResult["result"], v: bigint) => (out[k] = (out[k] ?? 0n) + v);
  const vaultLogs = parseEventLogs({ abi: vaultAbi, logs, strict: false });
  const escrowLogs = parseEventLogs({ abi: escrowAbi, logs, strict: false });
  for (const l of vaultLogs) {
    if (vault && !sameAddr(l.address, vault.vault)) continue;
    if (
      l.eventName === "Deposit" &&
      sameAddr(l.args.owner, plan.account) &&
      l.args.shares !== undefined
    )
      add("sharesOut", l.args.shares);
    if (
      l.eventName === "Withdraw" &&
      sameAddr(l.args.receiver, plan.account) &&
      l.args.assets !== undefined
    )
      add("collateralOut", l.args.assets);
  }
  for (const l of escrowLogs) {
    if (vault && !sameAddr(l.address, vault.escrow)) continue;
    if (
      l.eventName === "Claimed" &&
      sameAddr(l.args.account, plan.account) &&
      l.args.loanAmount !== undefined
    )
      add("loanOut", l.args.loanAmount);
    if (
      l.eventName === "Repaid" &&
      sameAddr(l.args.account, plan.account) &&
      l.args.shareAmount !== undefined
    )
      add("sharesReturned", l.args.shareAmount);
  }
  return out;
}

/**
 * Waits for `hash` with a timeout, following speed-ups ("repriced": the replacement's receipt is
 * used). A cancelled or replaced transaction throws `TX_REPLACED`; a timeout throws
 * `CONFIRMATION_TIMEOUT` with the hash.
 */
async function waitForReceipt(
  pc: PublicClient,
  hash: Hash,
  confirmations: number,
  timeout: number,
  step: { index: number; kind: TxStep["kind"] },
): Promise<{ hash: Hash; receipt: TransactionReceipt }> {
  let replacement: ReplacementReturnType | undefined;
  let receipt: TransactionReceipt;
  try {
    receipt = await pc.waitForTransactionReceipt({
      hash,
      confirmations,
      timeout,
      onReplaced: (r) => (replacement = r),
    });
  } catch (e) {
    const err = toBimaError(e, "Waiting for the receipt failed");
    if (err.code === BimaErrorCode.CONFIRMATION_TIMEOUT) {
      throw new BimaError(
        BimaErrorCode.CONFIRMATION_TIMEOUT,
        `Transaction ${hash} (${step.kind}) was not confirmed within ${Math.round(timeout / 1000)} s; it may still land, do not resend it`,
        { details: { pendingHash: hash, step: step.index, kind: step.kind }, cause: e },
      );
    }
    throw err;
  }
  if (replacement && replacement.reason !== "repriced") {
    throw new BimaError(
      BimaErrorCode.TX_REPLACED,
      `Transaction ${hash} (${step.kind}) was ${replacement.reason} in the wallet`,
      {
        details: {
          hash,
          replacedBy: replacement.transaction.hash,
          reason: replacement.reason,
          step: step.index,
          kind: step.kind,
        },
      },
    );
  }
  return { hash: replacement ? replacement.transaction.hash : hash, receipt };
}

/** Replays a mined, failed step at its block to recover the revert reason (best effort). */
async function minedRevertDetails(
  pc: PublicClient,
  step: TxStep,
  receipt: TransactionReceipt,
  gas: bigint,
): Promise<RevertDetails & { outOfGas?: true }> {
  const outOfGas = receipt.gasUsed >= gas ? { outOfGas: true as const } : {};
  try {
    await pc.call({
      account: step.from,
      to: step.to,
      data: step.data,
      value: 0n,
      blockNumber: receipt.blockNumber,
    });
  } catch (e) {
    const err = toBimaError(e);
    if (err.code === BimaErrorCode.REVERTED && err.details) {
      return { ...(err.details as RevertDetails), ...outOfGas };
    }
  }
  return { selector: "0x", ...outOfGas };
}

async function blockTime(pc: PublicClient): Promise<number> {
  const b = await pc.getBlock({ blockTag: "latest" });
  return Number(b.timestamp);
}

async function simulateOne(pc: PublicClient, step: TxStep) {
  try {
    await pc.call({ account: step.from, to: step.to, data: step.data, value: 0n });
    return undefined;
  } catch (e) {
    const err = toBimaError(e, "Simulation failed");
    if (err.code === BimaErrorCode.RPC_ERROR) throw err;
    return err;
  }
}

/**
 * Executes a plan with a viem WalletClient: validates it, then either sends one atomic EIP-5792
 * batch (when supported and fully simulated) or sends steps one by one, simulating each step
 * first and rebuilding the remaining steps from fresh state whenever a step depends on the
 * previous one or the plan has expired.
 */
export async function executePlan(o: ExecutePlanOptions): Promise<ExecutePlanResult> {
  const { client, plan } = o;
  const internals = getInternals(client);
  const pc = o.publicClient ?? internals.publicClient(plan.chainId);
  const confirmations = confirmationsFor(plan.chainId, o.confirmations);
  const mode = o.mode ?? "auto";
  const vaultEntry = internals.vault(plan.vaultId);
  const vaultAddrs = vaultEntry
    ? { vault: vaultEntry.contracts.vault, escrow: vaultEntry.contracts.escrow }
    : undefined;
  const progress: Progress = { sentHashes: [] };

  try {
    const account = await ensureWallet(o);
    client.tx.validate(plan);

    if (mode !== "sequential" && plan.steps.length > 1) {
      const atomic = await supportsAtomicBatch(o, account);
      if (atomic) {
        const sim = await client.tx.simulate(plan);
        if (sim.status === "revert" && !o.force) {
          throw new BimaError(
            BimaErrorCode.SIMULATION_FAILED,
            `Simulation failed at step ${sim.failedStep}: ${sim.error?.message ?? "reverted"}`,
            { details: { failedStep: sim.failedStep }, cause: sim.error },
          );
        }
        if (sim.status === "success" || (mode === "batch" && o.force)) {
          return await runBatch(o, account, pc, confirmations, vaultAddrs, progress);
        }
      }
      if (mode === "batch") {
        throw new BimaError(
          BimaErrorCode.SIMULATION_FAILED,
          atomic
            ? "Batch mode needs a full-plan simulation (eth_simulateV1), which this RPC doesn't support"
            : "The wallet does not support atomic batching on this chain",
        );
      }
    }
    return await runSequential(o, account, pc, confirmations, vaultAddrs, progress);
  } catch (e) {
    throw withProgress(toBimaError(e, "Execution failed"), progress);
  }
}

async function runBatch(
  o: ExecutePlanOptions,
  account: Account,
  pc: PublicClient,
  confirmations: number,
  vaultAddrs: { vault: string; escrow: string } | undefined,
  progress: Progress,
): Promise<ExecutePlanResult> {
  const { plan } = o;
  const timeout = o.receiptTimeoutMs ?? BATCH_TIMEOUT_MS;
  const { id } = await sendCalls(o.walletClient, {
    account,
    chain: CHAINS[plan.chainId].viemChain,
    calls: plan.steps.map((s) => ({ to: s.to, data: s.data, value: 0n })),
    forceAtomic: true,
  });
  progress.pendingHash = id;
  let status: Awaited<ReturnType<typeof waitForCallsStatus>>;
  try {
    status = await waitForCallsStatus(o.walletClient, { id, timeout });
  } catch (e) {
    const err = toBimaError(e, "Waiting for the batch failed");
    if (err.code === BimaErrorCode.CONFIRMATION_TIMEOUT) {
      throw new BimaError(
        BimaErrorCode.CONFIRMATION_TIMEOUT,
        `Batch ${id} was not confirmed within ${Math.round(timeout / 1000)} s; it may still land, do not resend it`,
        { details: { pendingHash: id, batchId: id }, cause: e },
      );
    }
    throw err;
  }
  const receipts = (status.receipts ?? []) as unknown as TransactionReceipt[];
  if (status.status !== "success") {
    progress.pendingHash = undefined;
    throw new BimaError(BimaErrorCode.REVERTED, `Batch ${id} failed (status ${status.status})`, {
      details: {
        selector: "0x",
        batchId: id,
        hashes: [...new Set(receipts.map((r) => r.transactionHash))],
      },
    });
  }
  const hashes = [...new Set(receipts.map((r) => r.transactionHash))];
  const full: TransactionReceipt[] = [];
  for (const [i, hash] of hashes.entries()) {
    const r = await waitForReceipt(
      pc,
      hash,
      confirmations,
      o.receiptTimeoutMs ?? RECEIPT_TIMEOUT_MS,
      {
        index: i,
        kind: plan.steps[i]?.kind ?? "deposit",
      },
    );
    full.push(r.receipt);
    progress.sentHashes.push(r.hash);
    safeOnStep(o, i, r.hash, r.receipt);
  }
  progress.pendingHash = undefined;
  return { hashes, result: parseResult(plan, full, vaultAddrs), mode: "batch", finalPlan: plan };
}

async function runSequential(
  o: ExecutePlanOptions,
  account: Account,
  pc: PublicClient,
  confirmations: number,
  vaultAddrs: { vault: string; escrow: string } | undefined,
  progress: Progress,
): Promise<ExecutePlanResult> {
  const { client } = o;
  const internals = getInternals(client);
  const timeout = o.receiptTimeoutMs ?? RECEIPT_TIMEOUT_MS;
  let current = o.plan;
  let idx = 0;
  const hashes = progress.sentHashes;
  const receipts: TransactionReceipt[] = [];

  while (idx < current.steps.length) {
    if (hashes.length >= MAX_TRANSACTIONS) {
      throw new BimaError(BimaErrorCode.PLAN_TAMPERED, "Too many transactions for one plan");
    }
    if ((await blockTime(pc)) > current.expiresAt) {
      current = await internals.rebuild(current);
      client.tx.validate(current);
      idx = 0;
      continue;
    }
    const step = current.steps[idx]!;
    const simError = await simulateOne(pc, step);
    if (simError && !o.force) {
      throw new BimaError(
        BimaErrorCode.SIMULATION_FAILED,
        `Step ${hashes.length} (${step.kind}) would revert: ${simError.message}`,
        {
          details: { step: hashes.length, kind: step.kind, revert: simError.details },
          cause: simError,
        },
      );
    }
    let gas: bigint;
    try {
      gas = await pc.estimateGas({ account: step.from, to: step.to, data: step.data, value: 0n });
    } catch {
      gas = step.gasFallback;
    }
    const sentHash = await sendTransaction(o.walletClient, {
      account,
      // the plan's chain (not walletClient.chain, which is stale after a switch): viem asserts
      // the wallet is on it before sending
      chain: CHAINS[step.chainId].viemChain,
      to: step.to,
      data: step.data,
      value: 0n,
      gas,
    });
    progress.pendingHash = sentHash;
    const { hash, receipt } = await waitForReceipt(pc, sentHash, confirmations, timeout, {
      index: hashes.length,
      kind: step.kind,
    });
    progress.pendingHash = undefined;
    if (receipt.status !== "success") {
      const details = await minedRevertDetails(pc, step, receipt, gas);
      const label = details.errorName ?? (details.outOfGas ? "out of gas" : "no reason");
      throw new BimaError(
        BimaErrorCode.REVERTED,
        `Transaction ${hash} (${step.kind}) reverted (${label})`,
        { details: { ...details, hash, step: hashes.length, kind: step.kind } },
      );
    }
    hashes.push(hash);
    receipts.push(receipt);
    safeOnStep(o, hashes.length - 1, hash, receipt);
    idx++;
    const next = current.steps[idx];
    if (next?.dependsOnPrevious) {
      current = await internals.rebuild(current);
      client.tx.validate(current);
      idx = 0;
    }
  }
  return {
    hashes,
    result: parseResult(o.plan, receipts, vaultAddrs),
    mode: "sequential",
    finalPlan: current,
  };
}
