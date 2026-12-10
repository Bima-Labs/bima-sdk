import type { Address, ContractFunctionParameters } from "viem";
import { vaultAbi } from "../abis/index.js";
import { BimaError } from "../errors/BimaError.js";
import { BimaErrorCode } from "../errors/codes.js";
import { toBimaError } from "../errors/decode.js";
import type { Registry } from "../registry/registry.js";
import type { VerifiedVault } from "../registry/verify.js";
import type { BlockRef, ChainClients } from "../rpc/clients.js";
import { readSnapshots, type VaultSnapshot } from "../state/index.js";
import type {
  BimaVaultsClient,
  ClaimQuoteInput,
  DepositQuoteInput,
  Quote,
  QuoteAmounts,
  RedeemQuoteInput,
  RepayQuoteInput,
  TxAction,
} from "../types.js";
import { parseAmount } from "../units/index.js";
import { assertAddress, throwIfAborted } from "../util/index.js";

interface QuoterDeps {
  registry: Registry;
  clients: ChainClients;
}

type UserSnapshot = VaultSnapshot & { user: NonNullable<VaultSnapshot["user"]> };

/**
 * Read-only quotes: expected amounts for each action, read on-chain at one block. Quotes don't
 * check whether the action is currently allowed; the plan builders do that.
 */
export function createQuoter({ registry, clients }: QuoterDeps): BimaVaultsClient["quote"] {
  function quote(
    action: TxAction,
    vault: VerifiedVault,
    block: BlockRef,
    amounts: QuoteAmounts,
    account?: Address,
  ): Quote {
    return {
      action,
      vaultId: vault.id,
      chainId: vault.chainId,
      ...(account ? { account } : {}),
      amounts,
      tokens: {
        collateral: { ...vault.collateral },
        loanToken: { ...vault.loanToken },
        shareDecimals: vault.shareDecimals,
      },
      asOf: { blockNumber: block.number, blockTimestamp: block.timestamp },
    };
  }

  async function readBigint(
    vault: VerifiedVault,
    call: ContractFunctionParameters,
    block: BlockRef,
    label: string,
  ): Promise<bigint> {
    const [r] = await clients.readMany(vault.chainId, [call], block.number);
    if (r?.status === "success") return r.result as bigint;
    const cause = r?.status === "failure" ? r.error : undefined;
    const err = toBimaError(cause ?? new Error(`${label} failed`), `${label} on ${vault.id}`);
    throw new BimaError(
      err.code === BimaErrorCode.REVERTED ? BimaErrorCode.RPC_ERROR : err.code,
      `Could not read ${label} for ${vault.id}: ${err.message}`,
      { details: { vaultId: vault.id, read: label, ...(err.details ?? {}) }, cause },
    );
  }

  async function userSnapshot(
    vault: VerifiedVault,
    account: Address,
    signal?: AbortSignal,
  ): Promise<UserSnapshot> {
    const { results } = await readSnapshots(clients, vault.chainId, [vault], { account });
    throwIfAborted(signal);
    const r = results[0]!;
    if (!r.ok) throw r.error;
    return r.snapshot as UserSnapshot;
  }

  const convertToAssets = (vault: VerifiedVault, shares: bigint): ContractFunctionParameters => ({
    address: vault.contracts.vault,
    abi: vaultAbi,
    functionName: "convertToAssets",
    args: [shares],
  });

  return {
    async deposit(i: DepositQuoteInput) {
      const account = i.account !== undefined ? assertAddress(i.account, "account") : undefined;
      const { vault } = await registry.get(i.vaultId, i.signal);
      const amount = parseAmount(i.amount, vault.collateral.decimals);
      const block = await clients.latestBlock(vault.chainId);
      const sharesOut = await readBigint(
        vault,
        {
          address: vault.contracts.vault,
          abi: vaultAbi,
          functionName: "previewDeposit",
          args: [amount],
        },
        block,
        "vault.previewDeposit()",
      );
      throwIfAborted(i.signal);
      return quote("deposit", vault, block, { collateralIn: amount, sharesOut }, account);
    },

    async claim(i: ClaimQuoteInput) {
      const account = assertAddress(i.account, "account");
      const { vault } = await registry.get(i.vaultId, i.signal);
      const snap = await userSnapshot(vault, account, i.signal);
      return quote(
        "claim",
        vault,
        snap.block,
        { loanOut: snap.user.claimable, sharesLocked: snap.user.walletShares },
        account,
      );
    },

    async repay(i: RepayQuoteInput) {
      const account = assertAddress(i.account, "account");
      const { vault } = await registry.get(i.vaultId, i.signal);
      const amount =
        i.amount === undefined || i.amount === "max"
          ? undefined
          : parseAmount(i.amount, vault.loanToken.decimals);
      const snap = await userSnapshot(vault, account, i.signal);
      const { owed, lockedShares } = snap.user;
      const repayIn = amount ?? owed;
      return quote(
        "repay",
        vault,
        snap.block,
        { repayIn, sharesReturned: sharesReturnedFor(lockedShares, owed, repayIn) },
        account,
      );
    },

    async redeem(i: RedeemQuoteInput) {
      const account = i.account !== undefined ? assertAddress(i.account, "account") : undefined;
      const max = i.shares === undefined || i.shares === "max";
      if (max && !account) {
        throw new BimaError(
          BimaErrorCode.INVALID_ADDRESS,
          'A redeem quote for "max" shares needs an account',
        );
      }
      const { vault } = await registry.get(i.vaultId, i.signal);
      const explicit = max ? undefined : parseAmount(i.shares as string, vault.shareDecimals);

      if (!account) {
        const block = await clients.latestBlock(vault.chainId);
        const collateralOut = await readBigint(
          vault,
          convertToAssets(vault, explicit!),
          block,
          "vault.convertToAssets()",
        );
        throwIfAborted(i.signal);
        return quote("redeem", vault, block, { sharesIn: explicit!, collateralOut });
      }

      const snap = await userSnapshot(vault, account, i.signal);
      const u = snap.user;
      // Same share accounting as the redeem builder: an outstanding loan is repaid first when
      // repay is open, which releases the locked shares.
      const repayFirst = u.owed > 0n && snap.state.can.repay;
      const sharesIn = explicit ?? (repayFirst ? u.walletShares + u.lockedShares : u.walletShares);
      const collateralOut =
        sharesIn > 0n
          ? await readBigint(
              vault,
              convertToAssets(vault, sharesIn),
              snap.block,
              "vault.convertToAssets()",
            )
          : 0n;
      throwIfAborted(i.signal);
      return quote(
        "redeem",
        vault,
        snap.block,
        {
          sharesIn,
          collateralOut,
          ...(repayFirst ? { repayIn: u.owed, sharesReturned: u.lockedShares } : {}),
        },
        account,
      );
    },
  };
}

/** Locked shares released by repaying `amount` of `owed` (pro rata, capped at all of them). */
function sharesReturnedFor(locked: bigint, owed: bigint, amount: bigint): bigint {
  if (owed <= 0n || amount <= 0n) return 0n;
  if (amount >= owed) return locked;
  return (locked * amount) / owed;
}
