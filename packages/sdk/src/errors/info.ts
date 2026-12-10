import type { Hex } from "viem";
import { BimaError, type RevertDetails } from "./BimaError.js";
import type { BimaErrorCode } from "./codes.js";
import { toBimaError } from "./decode.js";
import { ERROR_CODE_META, type ErrorCategory } from "./meta.js";

/** Wording shown to end users. */
export interface ErrorText {
  /** Short heading, e.g. "Deposit too small". */
  title: string;
  /** One or two sentences on what happened. */
  message: string;
  /** What the user can do next. */
  action: string;
}

/** Everything a UI needs to present an error. */
export interface ErrorInfo extends ErrorText {
  code: BimaErrorCode;
  category: ErrorCategory;
  /** Repeating the same call unchanged may succeed. */
  retryable: boolean;
  /** Nothing to show: the user cancelled in the wallet, or the caller aborted. */
  silent: boolean;
  /** Custom error name when a contract revert was decoded. */
  revertName?: string;
  /**
   * Transactions already sent before the failure (executor errors only). When non-empty, part
   * of the plan has landed: refresh state and don't resend those steps.
   */
  sentHashes?: readonly Hex[];
  /** Transaction (or batch id) still waiting for confirmation (`CONFIRMATION_TIMEOUT`). */
  pendingHash?: string;
  /** The normalized error. */
  error: BimaError;
}

/** Per-code overrides (e.g. translations). A function receives the error and the defaults. */
export type ErrorTextOverrides = Partial<
  Record<
    BimaErrorCode,
    Partial<ErrorText> | ((err: BimaError, defaults: ErrorText) => Partial<ErrorText>)
  >
>;

export interface GetErrorInfoOptions {
  messages?: ErrorTextOverrides;
}

/**
 * Default English wording. `message: undefined` means the error's own message is used: the
 * plan builders word those for end users and include the amounts (e.g. "Minimum deposit is
 * 0.01 WETH").
 */
export const DEFAULT_ERROR_TEXT: Readonly<
  Record<BimaErrorCode, { title: string; message?: string; action: string }>
> = {
  INVALID_CONFIG: {
    title: "Setup error",
    message: "This app isn't configured correctly for Bima vaults.",
    action: "Contact the app's support.",
  },
  CHAIN_NOT_ENABLED: {
    title: "Network not available",
    message: "This network isn't available here, or your wallet couldn't switch to it.",
    action: "Switch your wallet to the vault's network and try again.",
  },
  WRONG_ENVIRONMENT: {
    title: "Wrong network type",
    message: "This vault is on a test network and the app is on mainnet, or the other way round.",
    action: "Open the vault from the matching app.",
  },
  VAULT_NOT_FOUND: {
    title: "Vault not found",
    message: "This vault isn't available.",
    action: "Refresh the vault list.",
  },
  VAULT_UNVERIFIED: {
    title: "Vault unavailable",
    message: "This vault's on-chain state couldn't be verified, so it's disabled for safety.",
    action: "Try again later.",
  },
  INVALID_ADDRESS: {
    title: "Invalid address",
    message: "The wallet address isn't valid.",
    action: "Reconnect your wallet.",
  },
  INVALID_AMOUNT: { title: "Invalid amount", action: "Enter a valid amount." },
  DEPOSIT_CLOSED: {
    title: "Deposits closed",
    message: "This vault isn't accepting deposits right now.",
    action: "Choose another vault.",
  },
  BELOW_MIN_DEPOSIT: { title: "Deposit too small", action: "Increase the amount." },
  ABOVE_MAX_DEPOSIT: { title: "Deposit too large", action: "Lower the amount." },
  INSUFFICIENT_BALANCE: { title: "Insufficient balance", action: "Lower the amount." },
  CLAIM_NOT_OPEN: {
    title: "Claim not open",
    message: "The loan can't be claimed yet.",
    action: "Check back once the loan is funded.",
  },
  NOTHING_TO_CLAIM: {
    title: "Nothing to claim",
    message: "There's nothing for this wallet to claim.",
    action: "No action needed.",
  },
  REPAY_NOT_OPEN: {
    title: "Repay not open",
    message: "The loan can't be repaid yet.",
    action: "Check back when the loan matures.",
  },
  NOTHING_TO_REPAY: {
    title: "Nothing to repay",
    message: "This wallet has no outstanding loan.",
    action: "No action needed.",
  },
  ABOVE_OUTSTANDING: { title: "Amount too large", action: "Repay at most what you owe." },
  REDEEM_NOT_OPEN: {
    title: "Withdrawals not open",
    message: "Collateral can't be withdrawn from this vault yet.",
    action: "Check back when the loan ends.",
  },
  NOTHING_TO_REDEEM: {
    title: "Nothing to withdraw",
    message: "This wallet has no shares to withdraw.",
    action: "No action needed.",
  },
  BELOW_MIN_REDEEM: { title: "Withdrawal too small", action: "Increase the amount." },
  INVALID_REMAINDER: {
    title: "Amount leaves too little",
    action: "Withdraw everything, or leave at least the minimum.",
  },
  PLAN_EXPIRED: {
    title: "Quote expired",
    message: "The transaction details are out of date.",
    action: "Review the updated details and try again.",
  },
  PLAN_TAMPERED: {
    title: "Transaction blocked",
    message: "The transaction didn't pass the safety check and wasn't sent.",
    action: "Reload the page and try again.",
  },
  WALLET_NOT_CONNECTED: {
    title: "Wallet not connected",
    message: "Connect a wallet to continue.",
    action: "Connect your wallet.",
  },
  WALLET_ACCOUNT_MISMATCH: {
    title: "Different account selected",
    message: "Your wallet's active account isn't the one this transaction was prepared for.",
    action: "Switch to the right account in your wallet.",
  },
  WALLET_DISCONNECTED: {
    title: "Wallet disconnected",
    message: "Your wallet lost its connection.",
    action: "Reconnect your wallet and try again.",
  },
  INSUFFICIENT_GAS_FUNDS: {
    title: "Not enough for gas",
    message: "Your wallet doesn't have enough of the network's native token to pay the fee.",
    action: "Add funds for gas and try again.",
  },
  SIMULATION_FAILED: {
    title: "Transaction would fail",
    message: "This transaction would fail on-chain, so it wasn't sent.",
    action: "Refresh and try again.",
  },
  REVERTED: {
    title: "Transaction failed",
    message: "The transaction failed on-chain.",
    action: "Refresh and try again.",
  },
  USER_REJECTED: {
    title: "Request cancelled",
    message: "You cancelled the request in your wallet.",
    action: "Try again when ready.",
  },
  CONFIRMATION_TIMEOUT: {
    title: "Still pending",
    message: "The transaction was sent but isn't confirmed yet.",
    action: "Don't send it again: check your wallet or a block explorer.",
  },
  TX_REPLACED: {
    title: "Transaction replaced",
    message: "The transaction was cancelled or replaced in your wallet.",
    action: "Refresh and try again if needed.",
  },
  RPC_ERROR: {
    title: "Network problem",
    message: "We couldn't reach the blockchain network.",
    action: "Try again in a moment.",
  },
  ACCOUNTABLE_UNAVAILABLE: {
    title: "Vault data unavailable",
    message: "Vault information is temporarily unavailable.",
    action: "Try again in a moment.",
  },
  ACCOUNTABLE_BAD_RESPONSE: {
    title: "Vault data unavailable",
    message: "Vault information came back in an unexpected format.",
    action: "Try again later.",
  },
  ABORTED: {
    title: "Cancelled",
    message: "The request was cancelled.",
    action: "No action needed.",
  },
};

/** Plain-language messages for decoded custom errors (Bima ABIs + standard OpenZeppelin). */
export const REVERT_MESSAGES: Readonly<Record<string, string>> = {
  RedeemNotAllowed: "Withdrawals aren't allowed for this vault right now.",
  ExceedsMaxRedeem: "The amount is more than can be withdrawn right now.",
  InsufficientShares: "You don't have enough shares for this.",
  InsufficientAmount: "The amount is too small.",
  InsufficientLiquidity: "The vault doesn't have enough liquidity right now.",
  ExceedsRedeemLimit: "The amount is above the withdrawal limit.",
  NoRedeemRequest: "There's no withdrawal request to complete.",
  SharesNotTransferable: "Vault shares can't be transferred.",
  RepayNotAllowed: "The loan can't be repaid right now.",
  NothingToRepay: "There's nothing to repay.",
  AlreadyRepaid: "This loan is already repaid.",
  ExceedsOutstanding: "The amount is more than what's owed.",
  LoanNotOngoing: "The loan isn't active.",
  ERC20InsufficientBalance: "Your token balance is too low.",
  ERC20InsufficientAllowance: "The token approval is too low.",
  ERC4626ExceededMaxDeposit: "The amount is above the vault's deposit limit.",
  ERC4626ExceededMaxMint: "The amount is above the vault's limit.",
  ERC4626ExceededMaxWithdraw: "The amount is more than can be withdrawn.",
  ERC4626ExceededMaxRedeem: "The amount is more than can be withdrawn.",
  SafeERC20FailedOperation: "A token transfer failed.",
  EnforcedPause: "The vault is paused.",
  ReentrancyGuardReentrantCall: "The transaction was blocked by the contract.",
};

function revertNameOf(err: BimaError): string | undefined {
  for (let e: unknown = err, depth = 0; e && depth < 6; depth++) {
    if (e instanceof BimaError) {
      const d = e.details as
        (Partial<RevertDetails> & { revert?: Partial<RevertDetails> }) | undefined;
      const name = d?.errorName ?? d?.revert?.errorName;
      if (typeof name === "string") return name;
    }
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

/**
 * Turns any thrown value into what a UI needs: stable `code`, `category`, `retryable`,
 * `silent`, and end-user `title` / `message` / `action` (English by default; override per code
 * with `options.messages`, e.g. for translations).
 *
 * ```ts
 * catch (e) {
 *   const info = getErrorInfo(e);
 *   if (!info.silent) toast.error(info.title, { description: `${info.message} ${info.action}` });
 * }
 * ```
 */
export function getErrorInfo(err: unknown, options: GetErrorInfoOptions = {}): ErrorInfo {
  const e = toBimaError(err, "Request failed");
  const meta = ERROR_CODE_META[e.code] ?? { category: "internal", retryable: false, silent: false };
  const base = DEFAULT_ERROR_TEXT[e.code] ?? DEFAULT_ERROR_TEXT.RPC_ERROR;
  const revertName = revertNameOf(e);
  const revertMsg = revertName ? REVERT_MESSAGES[revertName] : undefined;
  const defaults: ErrorText = {
    title: base.title,
    message: revertMsg ?? base.message ?? e.message,
    action: base.action,
  };
  const o = options.messages?.[e.code];
  const custom = typeof o === "function" ? o(e, defaults) : (o ?? {});
  const d = (e.details ?? {}) as { sentHashes?: unknown; pendingHash?: unknown };
  const sentHashes = Array.isArray(d.sentHashes) ? (d.sentHashes as Hex[]) : undefined;
  return {
    ...defaults,
    ...custom,
    code: e.code,
    category: meta.category,
    retryable: meta.retryable,
    silent: meta.silent,
    ...(revertName ? { revertName } : {}),
    ...(sentHashes && sentHashes.length > 0 ? { sentHashes } : {}),
    ...(typeof d.pendingHash === "string" ? { pendingHash: d.pendingHash } : {}),
    error: e,
  };
}

/** Shorthand for `getErrorInfo(err).retryable`. */
export function isRetryable(err: unknown): boolean {
  return getErrorInfo(err).retryable;
}
