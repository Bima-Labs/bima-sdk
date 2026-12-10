import { decodeErrorResult, type Hex, isHex } from "viem";
import { allAbis } from "../abis/index.js";
import { BimaError, type RevertDetails } from "./BimaError.js";
import { BimaErrorCode } from "./codes.js";

interface ErrorLike {
  name?: unknown;
  code?: unknown;
  data?: unknown;
  raw?: unknown;
  cause?: unknown;
  shortMessage?: unknown;
  message?: unknown;
  details?: unknown;
}

function* chain(err: unknown): Generator<ErrorLike> {
  let cur: unknown = err;
  for (let depth = 0; cur && typeof cur === "object" && depth < 12; depth++) {
    yield cur as ErrorLike;
    cur = (cur as ErrorLike).cause;
  }
}

/** True when the wallet (or user) refused the request (EIP-1193 code 4001). */
export function isUserRejection(err: unknown): boolean {
  for (const e of chain(err)) {
    if (e.code === 4001 || e.name === "UserRejectedRequestError") return true;
    if (typeof e.message === "string" && /user (rejected|denied)/i.test(e.message)) return true;
  }
  return false;
}

/** Finds raw revert data anywhere in a viem error chain. */
export function findRevertData(err: unknown): Hex | undefined {
  for (const e of chain(err)) {
    if (typeof e.raw === "string" && isHex(e.raw)) return e.raw;
    if (typeof e.data === "string" && isHex(e.data)) return e.data;
    if (e.data && typeof e.data === "object") {
      const inner = (e.data as { data?: unknown }).data;
      if (typeof inner === "string" && isHex(inner)) return inner;
    }
  }
  return undefined;
}

function isRevert(err: unknown): boolean {
  for (const e of chain(err)) {
    const n = typeof e.name === "string" ? e.name : "";
    if (n === "ContractFunctionRevertedError" || n === "ExecutionRevertedError") return true;
    if (n === "RawContractError" || n === "CallExecutionError") return true;
    if (e.code === 3) return true;
    const m = typeof e.message === "string" ? e.message : "";
    if (/execution reverted|revert/i.test(m)) return true;
  }
  return false;
}

/** Decodes revert data against every known ABI. Unknown selectors keep only `selector`. */
export function decodeRevertData(data: Hex): RevertDetails {
  const selector = (data.length >= 10 ? data.slice(0, 10) : data) as Hex;
  if (data.length < 10) return { selector };
  try {
    const decoded = decodeErrorResult({ abi: allAbis, data });
    return { errorName: decoded.errorName, selector, args: decoded.args ?? [] };
  } catch {
    return { selector };
  }
}

/** True for a cancelled request: an `AbortError` (or an already-mapped `ABORTED`). */
export function isAbort(err: unknown): boolean {
  for (const e of chain(err)) {
    if (e instanceof BimaError) return e.code === BimaErrorCode.ABORTED;
    if (e.name === "AbortError") return true;
  }
  return false;
}

/** The error the SDK throws when the caller's `AbortSignal` fires. */
export function abortError(signal?: AbortSignal): BimaError {
  return new BimaError(BimaErrorCode.ABORTED, "The request was aborted", {
    ...(signal?.reason !== undefined ? { cause: signal.reason } : {}),
  });
}

/** Maps EIP-1193 provider errors that aren't rejections (4100, 4900, 4901). */
function walletCode(err: unknown): BimaErrorCode | undefined {
  for (const e of chain(err)) {
    const n = typeof e.name === "string" ? e.name : "";
    if (e.code === 4100 || n === "UnauthorizedProviderError") {
      return BimaErrorCode.WALLET_NOT_CONNECTED;
    }
    if (
      e.code === 4900 ||
      e.code === 4901 ||
      n === "ProviderDisconnectedError" ||
      n === "ChainDisconnectedError"
    ) {
      return BimaErrorCode.WALLET_DISCONNECTED;
    }
  }
  return undefined;
}

const INSUFFICIENT_FUNDS =
  /insufficient funds|exceeds transaction sender account balance|outoffunds/i;

/** True when the account can't pay for gas (viem `InsufficientFundsError` or the node's message). */
function isInsufficientFunds(err: unknown): boolean {
  for (const e of chain(err)) {
    if (e.name === "InsufficientFundsError") return true;
    for (const m of [e.shortMessage, e.details, e.message]) {
      if (typeof m === "string" && INSUFFICIENT_FUNDS.test(m)) return true;
    }
  }
  return false;
}

function isConfirmationTimeout(err: unknown): boolean {
  for (const e of chain(err)) {
    if (
      e.name === "WaitForTransactionReceiptTimeoutError" ||
      e.name === "WaitForCallsStatusTimeoutError"
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Maps any thrown value (viem error, RPC error, wallet error) to a {@link BimaError}.
 * Existing BimaErrors pass through unchanged.
 */
export function toBimaError(err: unknown, context = "RPC request failed"): BimaError {
  if (err instanceof BimaError) return err;
  if (isAbort(err)) {
    return new BimaError(BimaErrorCode.ABORTED, "The request was aborted", { cause: err });
  }
  if (isUserRejection(err)) {
    return new BimaError(BimaErrorCode.USER_REJECTED, "The user rejected the request", {
      cause: err,
    });
  }
  const wallet = walletCode(err);
  if (wallet === BimaErrorCode.WALLET_NOT_CONNECTED) {
    return new BimaError(wallet, "The wallet has not authorized this account or method", {
      cause: err,
    });
  }
  if (wallet === BimaErrorCode.WALLET_DISCONNECTED) {
    return new BimaError(wallet, "The wallet is disconnected", { cause: err });
  }
  if (isConfirmationTimeout(err)) {
    return new BimaError(
      BimaErrorCode.CONFIRMATION_TIMEOUT,
      "Timed out waiting for the transaction to be confirmed",
      { cause: err },
    );
  }
  const data = findRevertData(err);
  if (data === undefined && isInsufficientFunds(err)) {
    return new BimaError(
      BimaErrorCode.INSUFFICIENT_GAS_FUNDS,
      "Not enough native token to pay for gas",
      { cause: err },
    );
  }
  if (data !== undefined || isRevert(err)) {
    const details = data ? decodeRevertData(data) : { selector: "0x" as Hex };
    const label = details.errorName ?? `selector ${details.selector}`;
    return new BimaError(BimaErrorCode.REVERTED, `Contract reverted (${label})`, {
      details,
      cause: err,
    });
  }
  const msg =
    err && typeof err === "object" && typeof (err as ErrorLike).shortMessage === "string"
      ? ((err as ErrorLike).shortMessage as string)
      : err instanceof Error
        ? err.message
        : String(err);
  return new BimaError(BimaErrorCode.RPC_ERROR, `${context}: ${msg}`, { cause: err });
}
