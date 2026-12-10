import { readFileSync } from "node:fs";
import {
  BaseError,
  ContractFunctionRevertedError,
  encodeErrorResult,
  InsufficientFundsError,
  UserRejectedRequestError,
  WaitForTransactionReceiptTimeoutError,
} from "viem";
import { describe, expect, it } from "vitest";
import { escrowAbi, standardErrorsAbi, vaultAbi } from "../../src/abis/index.js";
import {
  ALL_ERROR_CODES,
  BimaError,
  BimaErrorCode,
  decodeRevertData,
  DEFAULT_ERROR_TEXT,
  ERROR_CODE_META,
  findRevertData,
  getErrorInfo,
  isAbort,
  isBimaError,
  isRetryable,
  isUserRejection,
  toBimaError,
} from "../../src/errors/index.js";

describe("BimaError", () => {
  it("carries code, details and serialises", () => {
    const e = new BimaError("DEPOSIT_CLOSED", "closed", { details: { status: "matured" } });
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe("BimaError");
    expect(e.toJSON()).toEqual({
      name: "BimaError",
      code: "DEPOSIT_CLOSED",
      message: "closed",
      details: { status: "matured" },
    });
    expect(isBimaError(e)).toBe(true);
    expect(isBimaError(e, "DEPOSIT_CLOSED")).toBe(true);
    expect(isBimaError(e, "REVERTED")).toBe(false);
    expect(isBimaError(new Error("x"))).toBe(false);
  });

  it("exposes every documented code", () => {
    expect(ALL_ERROR_CODES).toHaveLength(35);
    expect(new Set(ALL_ERROR_CODES).size).toBe(ALL_ERROR_CODES.length);
    for (const c of ALL_ERROR_CODES) expect(BimaErrorCode[c]).toBe(c);
  });
});

describe("revert decoding", () => {
  it("decodes known custom errors", () => {
    const data = encodeErrorResult({ abi: escrowAbi, errorName: "ExceedsOutstanding" });
    expect(decodeRevertData(data)).toEqual({
      errorName: "ExceedsOutstanding",
      selector: data.slice(0, 10),
      args: [],
    });
    const v = encodeErrorResult({ abi: vaultAbi, errorName: "RedeemNotAllowed" });
    expect(decodeRevertData(v).errorName).toBe("RedeemNotAllowed");
  });

  it("keeps only the selector for unknown errors", () => {
    expect(decodeRevertData("0xdeadbeef00")).toEqual({ selector: "0xdeadbeef" });
    expect(decodeRevertData("0x")).toEqual({ selector: "0x" });
  });

  it("maps a raw RPC revert to REVERTED with selector", () => {
    const err = Object.assign(new Error("execution reverted"), { code: 3, data: "0x12345678" });
    const e = toBimaError(err);
    expect(e.code).toBe("REVERTED");
    expect(e.details).toEqual({ selector: "0x12345678" });
    expect(findRevertData({ cause: { data: { data: "0xabcdef01" } } })).toBe("0xabcdef01");
  });

  it("decodes a viem ContractFunctionRevertedError chain", () => {
    const data = encodeErrorResult({ abi: vaultAbi, errorName: "InsufficientLiquidity" });
    const inner = new ContractFunctionRevertedError({
      abi: vaultAbi,
      data,
      functionName: "redeem",
    });
    const outer = new BaseError("call failed", { cause: inner });
    const e = toBimaError(outer);
    expect(e.code).toBe("REVERTED");
    expect((e.details as { errorName?: string }).errorName).toBe("InsufficientLiquidity");
  });

  it("an empty revert is REVERTED with selector 0x", () => {
    const e = toBimaError(
      Object.assign(new Error("execution reverted"), { name: "ExecutionRevertedError" }),
    );
    expect(e.code).toBe("REVERTED");
    expect(e.details).toEqual({ selector: "0x" });
  });

  it("maps user rejection", () => {
    const rej = new UserRejectedRequestError(new Error("nope"));
    expect(isUserRejection(rej)).toBe(true);
    expect(toBimaError(rej).code).toBe("USER_REJECTED");
    expect(toBimaError({ code: 4001, message: "User denied" }).code).toBe("USER_REJECTED");
  });

  it("maps everything else to RPC_ERROR and passes BimaErrors through", () => {
    expect(toBimaError(new Error("socket hang up")).code).toBe("RPC_ERROR");
    expect(toBimaError("weird").code).toBe("RPC_ERROR");
    const b = new BimaError("VAULT_NOT_FOUND", "x");
    expect(toBimaError(b)).toBe(b);
  });
});

describe("toBimaError: wallet, gas, timeouts, aborts", () => {
  it("maps aborts to ABORTED", () => {
    const abort = new DOMException("stop", "AbortError");
    expect(isAbort(abort)).toBe(true);
    expect(toBimaError(abort).code).toBe("ABORTED");
    expect(toBimaError(new Error("wrapped", { cause: abort })).code).toBe("ABORTED");
  });

  it("maps EIP-1193 4100 / 4900 / 4901", () => {
    expect(toBimaError({ code: 4100, message: "Unauthorized" }).code).toBe("WALLET_NOT_CONNECTED");
    expect(toBimaError({ code: 4900, message: "Disconnected" }).code).toBe("WALLET_DISCONNECTED");
    expect(toBimaError({ code: 4901, message: "Chain disconnected" }).code).toBe(
      "WALLET_DISCONNECTED",
    );
  });

  it("maps missing gas funds to INSUFFICIENT_GAS_FUNDS", () => {
    expect(toBimaError(new InsufficientFundsError()).code).toBe("INSUFFICIENT_GAS_FUNDS");
    expect(
      toBimaError({ code: -32000, message: "insufficient funds for gas * price + value" }).code,
    ).toBe("INSUFFICIENT_GAS_FUNDS");
  });

  it("a revert carrying data stays REVERTED even if its text mentions funds", () => {
    const data = encodeErrorResult({ abi: vaultAbi, errorName: "InsufficientLiquidity" });
    const e = toBimaError({ code: 3, message: "execution reverted: insufficient funds", data });
    expect(e.code).toBe("REVERTED");
  });

  it("maps receipt timeouts to CONFIRMATION_TIMEOUT", () => {
    const t = new WaitForTransactionReceiptTimeoutError({ hash: `0x${"12".repeat(32)}` });
    expect(toBimaError(t).code).toBe("CONFIRMATION_TIMEOUT");
  });

  it("decodes standard OpenZeppelin errors", () => {
    const data = encodeErrorResult({
      abi: standardErrorsAbi,
      errorName: "ERC20InsufficientBalance",
      args: ["0x0000000000000000000000000000000000000001", 1n, 2n],
    });
    expect(decodeRevertData(data).errorName).toBe("ERC20InsufficientBalance");
  });
});

describe("error metadata and getErrorInfo", () => {
  it("every code has metadata and default wording", () => {
    for (const c of ALL_ERROR_CODES) {
      expect(ERROR_CODE_META[c], c).toBeDefined();
      expect(DEFAULT_ERROR_TEXT[c]?.title, c).toBeTruthy();
      expect(DEFAULT_ERROR_TEXT[c]?.action, c).toBeTruthy();
    }
  });

  it("every code is documented in docs/errors.md, and nothing else is", () => {
    const md = readFileSync(new URL("../../../../docs/errors.md", import.meta.url), "utf8");
    const documented = new Set([...md.matchAll(/^\| `([A-Z_]+)`/gm)].map((m) => m[1] as string));
    expect([...documented].sort()).toEqual([...ALL_ERROR_CODES].sort());
  });

  it("exposes category and retryable on BimaError", () => {
    expect(new BimaError("RPC_ERROR", "x").retryable).toBe(true);
    expect(new BimaError("RPC_ERROR", "x").category).toBe("network");
    expect(new BimaError("CONFIRMATION_TIMEOUT", "x").retryable).toBe(false);
    expect(new BimaError("BELOW_MIN_DEPOSIT", "x").category).toBe("input");
    expect(isRetryable(new Error("socket hang up"))).toBe(true);
  });

  it("uses the builder's own message for amount errors", () => {
    const info = getErrorInfo(
      new BimaError("BELOW_MIN_DEPOSIT", "Minimum deposit is 0.01 WETH", {
        details: { minDeposit: 10n ** 16n, amount: 1n, symbol: "WETH", decimals: 18 },
      }),
    );
    expect(info).toMatchObject({
      code: "BELOW_MIN_DEPOSIT",
      category: "input",
      retryable: false,
      silent: false,
      title: "Deposit too small",
      message: "Minimum deposit is 0.01 WETH",
    });
  });

  it("explains decoded reverts, also when wrapped in SIMULATION_FAILED", () => {
    const reverted = new BimaError("REVERTED", "Contract reverted (InsufficientLiquidity)", {
      details: { errorName: "InsufficientLiquidity", selector: "0x12345678" },
    });
    expect(getErrorInfo(reverted)).toMatchObject({
      revertName: "InsufficientLiquidity",
      message: "The vault doesn't have enough liquidity right now.",
    });
    const sim = new BimaError("SIMULATION_FAILED", "Step 0 (redeem) would revert", {
      details: { step: 0, kind: "redeem", revert: reverted.details },
      cause: reverted,
    });
    expect(getErrorInfo(sim)).toMatchObject({
      code: "SIMULATION_FAILED",
      title: "Transaction would fail",
      revertName: "InsufficientLiquidity",
    });
  });

  it("flags silent errors, surfaces progress and normalizes unknown values", () => {
    expect(getErrorInfo({ code: 4001, message: "User rejected" }).silent).toBe(true);
    expect(getErrorInfo(new DOMException("x", "AbortError")).silent).toBe(true);
    const partial = new BimaError("USER_REJECTED", "x", {
      details: { sentHashes: [`0x${"ab".repeat(32)}`] },
    });
    expect(getErrorInfo(partial).sentHashes).toHaveLength(1);
    const pending = new BimaError("CONFIRMATION_TIMEOUT", "x", {
      details: { pendingHash: `0x${"cd".repeat(32)}` },
    });
    expect(getErrorInfo(pending)).toMatchObject({ pendingHash: `0x${"cd".repeat(32)}` });
    expect(getErrorInfo("weird")).toMatchObject({ code: "RPC_ERROR", retryable: true });
  });

  it("applies per-code overrides (object or function)", () => {
    const err = new BimaError("DEPOSIT_CLOSED", "closed");
    expect(
      getErrorInfo(err, { messages: { DEPOSIT_CLOSED: { title: "Dépôts fermés" } } }).title,
    ).toBe("Dépôts fermés");
    const info = getErrorInfo(err, {
      messages: { DEPOSIT_CLOSED: (e, d) => ({ message: `${d.message} [${e.code}]` }) },
    });
    expect(info.message).toBe("This vault isn't accepting deposits right now. [DEPOSIT_CLOSED]");
    expect(info.title).toBe("Deposits closed");
  });
});
