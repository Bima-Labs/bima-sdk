import type { Address, Hex } from "viem";
import type { ChainId, Environment } from "./config/chains.js";
import type { BimaError } from "./errors/BimaError.js";

export type { ChainId, Environment };

export interface TokenRef {
  address: Address;
  symbol: string;
  decimals: number;
}

export type VaultStatus =
  | "upcoming"
  | "deposit-open"
  | "awaiting-acceptance"
  | "acceptance-expired"
  | "awaiting-funding"
  | "claim-open"
  | "matured"
  | "redeem-open"
  | "defaulted";

/** The four partner-facing filters. Several filters combine as OR. */
export type VaultFilter = "deposit-open" | "loan-not-accepted" | "claim-open" | "redeem-open";

export type VaultId = `${ChainId}:${Lowercase<Address>}`;

/** A value that came from Accountable: display-only, never used for transactions. */
export interface AccountableValue<T> {
  value: T;
  source: "accountable";
}

export interface UserPosition {
  /** Vault shares in the wallet. */
  walletShares: bigint;
  /** Shares locked in the escrow (after claiming). */
  lockedShares: bigint;
  /** `vault.maxRedeem(account)`. */
  redeemableShares: bigint;
  /** Wallet balance of the collateral token. */
  collateralBalance: bigint;
  /** Loan-token units claimable now (`escrow.pending`). */
  claimable: bigint;
  /** Loan-token units borrowed and still owed (`escrow.loanClaimed`). */
  owed: bigint;
  loanStatus: "none" | "outstanding" | "partial" | "repaid";
  actionNeeded: boolean;
  /** From Accountable `/overview` (`total_invested_in_usd`). Display only; `null` when unavailable. */
  valueUsd: AccountableValue<number | null>;
}

export interface VaultSummary {
  /** `${chainId}:${lowercase strategy address}` */
  id: VaultId;
  environment: Environment;
  chainId: ChainId;
  accountableId: number;
  name: string;
  contracts: { strategy: Address; vault: Address; escrow: Address };
  collateral: TokenRef;
  loanToken: TokenRef;
  shareDecimals: number;
  status: VaultStatus;
  can: { deposit: boolean; claim: boolean; repay: boolean; redeem: boolean };
  redeemReason?: "repaid" | "rejected" | "default-covered";
  terms: { termDays: number; ltvBps: 5000; minDeposit: bigint; minRedeem: bigint };
  capacity: {
    max: bigint;
    min: bigint;
    filled: bigint;
    remaining: bigint;
    minMet: boolean;
    isFull: boolean;
  };
  /** Unix seconds (block time). */
  deadlines: {
    depositClosesAt: number;
    acceptBy: number;
    maturesAt?: number;
    reclaimAfter?: number;
  };
  tvlUsd: AccountableValue<number | null>;
  /** Present when `account` was passed. */
  user?: UserPosition;
  asOf: { blockNumber: bigint; blockTimestamp: number };
  /**
   * `true` when Accountable was unreachable and the registry served is older than its TTL
   * (stale-while-error). On-chain state in the summary is still live.
   */
  stale?: boolean;
}

export type TxAction = "deposit" | "claim" | "repay" | "redeem";

export interface TxStep {
  kind: "approve" | "deposit" | "claim" | "repay" | "requestRedeem" | "redeem";
  chainId: ChainId;
  from: Address;
  to: Address;
  data: Hex;
  value: 0n;
  /** The step relies on the effects of the previous one (rebuild before sending if unbatched). */
  dependsOnPrevious: boolean;
  description: string;
  /** Gas limit to use when estimation fails because an earlier step hasn't landed yet. */
  gasFallback: bigint;
}

export type PlanWarning =
  "CLAIM_LOCKS_ALL_SHARES" | "RECLAIM_DEADLINE" | "REDEEM_NOT_OPEN_YET" | "PRICE_DISPLAY_ONLY";

export interface TxPlan {
  action: TxAction;
  vaultId: VaultId;
  chainId: ChainId;
  account: Address;
  steps: TxStep[];
  preview: {
    sharesOut?: bigint;
    loanOut?: bigint;
    repayIn?: bigint;
    sharesReturned?: bigint;
    collateralOut?: bigint;
  };
  warnings: PlanWarning[];
  builtAt: { blockNumber: bigint; blockTimestamp: number };
  /** `builtAt.blockTimestamp + 120`. Executors must rebuild after this (block time). */
  expiresAt: number;
  /** The builder input, so executors can rebuild the plan from fresh state. */
  input?: { amount?: string; shares?: string };
  /** Deadlines relevant to the warnings (e.g. `reclaimAfter` for `RECLAIM_DEADLINE`). */
  deadlines?: { reclaimAfter?: number };
}

export interface ListQuery {
  filter?: VaultFilter[];
  status?: VaultStatus[];
  chainId?: ChainId[];
  /** Collateral symbols or addresses (case-insensitive). */
  collateral?: string[];
  account?: Address;
  onlyMine?: boolean;
  signal?: AbortSignal;
}

export interface SimulationResult {
  status: "success" | "revert" | "incomplete";
  /** Index of the step that reverted. */
  failedStep?: number;
  error?: BimaError;
  /** Number of steps actually simulated. */
  simulatedSteps?: number;
}

export interface DepositInput {
  vaultId: string;
  account: Address;
  /** Collateral amount as a decimal string (e.g. `"0.05"`). */
  amount: string;
}
export interface ClaimInput {
  vaultId: string;
  account: Address;
}
export interface RepayInput {
  vaultId: string;
  account: Address;
  /** Loan-token amount as a decimal string, or `"max"` (default) for everything owed. */
  amount?: string | "max";
}
export interface RedeemInput {
  vaultId: string;
  account: Address;
  /** Shares as a decimal string, or `"max"` (default). */
  shares?: string | "max";
}

/** Expected amounts for an action, read on-chain at one block. Display only. */
export interface QuoteAmounts {
  /** Collateral put in (deposit). */
  collateralIn?: bigint;
  /** Vault shares received: `vault.previewDeposit(amount)` (deposit). */
  sharesOut?: bigint;
  /** Loan tokens received: `escrow.pending(account)` (claim). */
  loanOut?: bigint;
  /** Wallet shares locked in the escrow by the claim (claim). */
  sharesLocked?: bigint;
  /** Loan tokens paid back (repay; redeem when the loan is outstanding and repay is open). */
  repayIn?: bigint;
  /** Locked shares released by the repayment (repay; redeem with a repayment). */
  sharesReturned?: bigint;
  /** Shares redeemed (redeem). */
  sharesIn?: bigint;
  /** Collateral received: `vault.convertToAssets(shares)` (redeem). */
  collateralOut?: bigint;
}

/**
 * A read-only estimate of what an action returns. Quotes never check whether the action is
 * allowed (status, minimums, balances): build a plan with `tx.*` for that. They throw only for
 * malformed input (`INVALID_AMOUNT`, `INVALID_ADDRESS`), lookups (`VAULT_NOT_FOUND`…) and
 * transport errors.
 */
export interface Quote {
  action: TxAction;
  vaultId: VaultId;
  chainId: ChainId;
  account?: Address;
  amounts: QuoteAmounts;
  /** Tokens the amounts are denominated in, for formatting. */
  tokens: { collateral: TokenRef; loanToken: TokenRef; shareDecimals: number };
  asOf: { blockNumber: bigint; blockTimestamp: number };
}

export interface DepositQuoteInput {
  vaultId: string;
  /** Collateral amount as a decimal string. */
  amount: string;
  account?: Address;
  signal?: AbortSignal;
}
export interface ClaimQuoteInput {
  vaultId: string;
  account: Address;
  signal?: AbortSignal;
}
export interface RepayQuoteInput {
  vaultId: string;
  account: Address;
  /** Loan-token amount as a decimal string, or `"max"` (default) for everything owed. */
  amount?: string | "max";
  signal?: AbortSignal;
}
export interface RedeemQuoteInput {
  vaultId: string;
  /** Required for `shares: "max"` and to include a repayment of an outstanding loan. */
  account?: Address;
  /** Shares as a decimal string, or `"max"` (default; needs `account`). */
  shares?: string | "max";
  signal?: AbortSignal;
}

export interface BimaVaultsClient {
  readonly environment: Environment;
  vaults: {
    list(q?: ListQuery): Promise<VaultSummary[]>;
    get(
      id: VaultId | string,
      q?: { account?: Address; signal?: AbortSignal },
    ): Promise<VaultSummary>;
    /** Forces registry re-discovery from Accountable and on-chain re-verification. */
    refresh(): Promise<void>;
  };
  tx: {
    deposit(i: DepositInput): Promise<TxPlan>;
    claim(i: ClaimInput): Promise<TxPlan>;
    repay(i: RepayInput): Promise<TxPlan>;
    redeem(i: RedeemInput): Promise<TxPlan>;
    simulate(plan: TxPlan): Promise<SimulationResult>;
    /** Re-decodes calldata and re-checks targets against the verified registry. Throws `PLAN_TAMPERED` / `PLAN_EXPIRED`. */
    validate(plan: TxPlan): void;
  };
  /** Read-only estimates of what each action returns (no pass/fail checks). */
  quote: {
    deposit(i: DepositQuoteInput): Promise<Quote>;
    claim(i: ClaimQuoteInput): Promise<Quote>;
    repay(i: RepayQuoteInput): Promise<Quote>;
    redeem(i: RedeemQuoteInput): Promise<Quote>;
  };
}
