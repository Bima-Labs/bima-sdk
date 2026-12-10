import { BimaErrorCode } from "./codes.js";

/**
 * Where an error comes from, for UI handling:
 * - `input`: the user can fix it by changing what they typed.
 * - `state`: the vault or position doesn't allow the action right now.
 * - `wallet`: the wallet (connection, account, gas funds, a user decision) is the cause.
 * - `network`: an RPC, Accountable or confirmation problem.
 * - `config`: the integrator's setup is wrong.
 * - `internal`: an SDK-level problem (cancellation, tampered plan, unexpected data).
 */
export type ErrorCategory = "input" | "state" | "wallet" | "network" | "config" | "internal";

export interface ErrorCodeMeta {
  category: ErrorCategory;
  /** Repeating the same call unchanged (after a short wait) may succeed. */
  retryable: boolean;
  /** Not a failure to show: the user cancelled, or the caller aborted. */
  silent: boolean;
}

const m = (category: ErrorCategory, retryable = false, silent = false): ErrorCodeMeta => ({
  category,
  retryable,
  silent,
});

/** Category and handling flags for every {@link BimaErrorCode}. */
export const ERROR_CODE_META: Readonly<Record<BimaErrorCode, ErrorCodeMeta>> = {
  [BimaErrorCode.INVALID_CONFIG]: m("config"),
  [BimaErrorCode.CHAIN_NOT_ENABLED]: m("config"),
  [BimaErrorCode.WRONG_ENVIRONMENT]: m("config"),
  [BimaErrorCode.VAULT_NOT_FOUND]: m("state"),
  [BimaErrorCode.VAULT_UNVERIFIED]: m("state"),
  [BimaErrorCode.INVALID_ADDRESS]: m("input"),
  [BimaErrorCode.INVALID_AMOUNT]: m("input"),
  [BimaErrorCode.DEPOSIT_CLOSED]: m("state"),
  [BimaErrorCode.BELOW_MIN_DEPOSIT]: m("input"),
  [BimaErrorCode.ABOVE_MAX_DEPOSIT]: m("input"),
  [BimaErrorCode.INSUFFICIENT_BALANCE]: m("input"),
  [BimaErrorCode.CLAIM_NOT_OPEN]: m("state"),
  [BimaErrorCode.NOTHING_TO_CLAIM]: m("state"),
  [BimaErrorCode.REPAY_NOT_OPEN]: m("state"),
  [BimaErrorCode.NOTHING_TO_REPAY]: m("state"),
  [BimaErrorCode.ABOVE_OUTSTANDING]: m("input"),
  [BimaErrorCode.REDEEM_NOT_OPEN]: m("state"),
  [BimaErrorCode.NOTHING_TO_REDEEM]: m("state"),
  [BimaErrorCode.BELOW_MIN_REDEEM]: m("input"),
  [BimaErrorCode.INVALID_REMAINDER]: m("input"),
  [BimaErrorCode.PLAN_EXPIRED]: m("state", true),
  [BimaErrorCode.PLAN_TAMPERED]: m("internal"),
  [BimaErrorCode.WALLET_NOT_CONNECTED]: m("wallet"),
  [BimaErrorCode.WALLET_ACCOUNT_MISMATCH]: m("wallet"),
  [BimaErrorCode.WALLET_DISCONNECTED]: m("wallet"),
  [BimaErrorCode.INSUFFICIENT_GAS_FUNDS]: m("wallet"),
  [BimaErrorCode.SIMULATION_FAILED]: m("state"),
  [BimaErrorCode.REVERTED]: m("state"),
  [BimaErrorCode.USER_REJECTED]: m("wallet", false, true),
  // Never retry blindly: the transaction may still land.
  [BimaErrorCode.CONFIRMATION_TIMEOUT]: m("network"),
  [BimaErrorCode.TX_REPLACED]: m("wallet"),
  [BimaErrorCode.RPC_ERROR]: m("network", true),
  [BimaErrorCode.ACCOUNTABLE_UNAVAILABLE]: m("network", true),
  [BimaErrorCode.ACCOUNTABLE_BAD_RESPONSE]: m("internal"),
  [BimaErrorCode.ABORTED]: m("internal", false, true),
};
