import { describe, expect, it } from "vitest";
import { A, DAY, E18, makeWorld } from "../helpers/world.js";

describe("quote", () => {
  it("deposit: previewDeposit at one block, no account needed, no state checks", async () => {
    // loanState 4 (Rejected): deposits are closed, but a quote doesn't check that.
    const w = makeWorld((s) => (s.loanState = 4));
    const q = await w.client.quote.deposit({ vaultId: w.vaultId, amount: "1.5" });
    expect(q).toMatchObject({
      action: "deposit",
      vaultId: w.vaultId,
      chainId: 10143,
      amounts: { collateralIn: 15n * 10n ** 17n, sharesOut: 15n * 10n ** 17n },
      tokens: { shareDecimals: 18 },
      asOf: { blockNumber: w.chain.blockNumber },
    });
    expect(q.account).toBeUndefined();
    // more than the balance is fine too
    const big = await w.client.quote.deposit({
      vaultId: w.vaultId,
      amount: "1000000",
      account: A.user,
    });
    expect(big.amounts.sharesOut).toBe(1_000_000n * E18);
    expect(big.account).toBe(A.user);
  });

  it("deposit: still validates the input", async () => {
    const w = makeWorld();
    await expect(
      w.client.quote.deposit({ vaultId: w.vaultId, amount: "abc" }),
    ).rejects.toMatchObject({ code: "INVALID_AMOUNT" });
    await expect(
      w.client.quote.deposit({
        vaultId: "10143:0x0000000000000000000000000000000000000bad",
        amount: "1",
      }),
    ).rejects.toMatchObject({ code: "VAULT_NOT_FOUND" });
  });

  it("claim: pending loan and the shares that get locked", async () => {
    const w = makeWorld((s) => {
      s.walletShares = 2n * E18;
      s.pending = 500n * E18;
    });
    const q = await w.client.quote.claim({ vaultId: w.vaultId, account: A.user });
    expect(q.amounts).toEqual({ loanOut: 500n * E18, sharesLocked: 2n * E18 });
  });

  it("repay: max and partial amounts, shares released pro rata", async () => {
    const w = makeWorld((s) => {
      s.owed = 100n * E18;
      s.lockedShares = 2n * E18;
    });
    const max = await w.client.quote.repay({ vaultId: w.vaultId, account: A.user });
    expect(max.amounts).toEqual({ repayIn: 100n * E18, sharesReturned: 2n * E18 });
    const half = await w.client.quote.repay({ vaultId: w.vaultId, account: A.user, amount: "50" });
    expect(half.amounts).toEqual({ repayIn: 50n * E18, sharesReturned: E18 });
    const over = await w.client.quote.repay({ vaultId: w.vaultId, account: A.user, amount: "500" });
    expect(over.amounts.sharesReturned).toBe(2n * E18);
  });

  it("redeem: explicit shares without an account; max needs an account", async () => {
    const w = makeWorld();
    const q = await w.client.quote.redeem({ vaultId: w.vaultId, shares: "3" });
    expect(q.amounts).toEqual({ sharesIn: 3n * E18, collateralOut: 3n * E18 });
    await expect(w.client.quote.redeem({ vaultId: w.vaultId })).rejects.toMatchObject({
      code: "INVALID_ADDRESS",
    });
  });

  it("redeem max: includes the repayment and locked shares when repay is open", async () => {
    const w = makeWorld((s) => {
      s.loanState = 5;
      s.repaidAt = BigInt(1_800_000_000 - DAY);
      s.owed = 100n * E18;
      s.lockedShares = 2n * E18;
      s.walletShares = E18;
    });
    const q = await w.client.quote.redeem({ vaultId: w.vaultId, account: A.user });
    expect(q.amounts).toEqual({
      sharesIn: 3n * E18,
      collateralOut: 3n * E18,
      repayIn: 100n * E18,
      sharesReturned: 2n * E18,
    });
  });

  it("redeem max with nothing to redeem quotes zero", async () => {
    const w = makeWorld();
    const q = await w.client.quote.redeem({ vaultId: w.vaultId, account: A.user });
    expect(q.amounts).toEqual({ sharesIn: 0n, collateralOut: 0n });
  });

  it("honours abort signals", async () => {
    const w = makeWorld();
    const ctrl = new AbortController();
    ctrl.abort();
    await expect(
      w.client.quote.deposit({ vaultId: w.vaultId, amount: "1", signal: ctrl.signal }),
    ).rejects.toMatchObject({ code: "ABORTED" });
  });
});
