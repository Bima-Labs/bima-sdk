# viem executor (`@bima-labs/vaults-sdk/viem`)

```ts
import { executePlan } from "@bima-labs/vaults-sdk/viem";

const plan = await bima.tx.claim({ vaultId, account });
const { hashes, result, mode } = await executePlan({
  client: bima,
  walletClient, // viem WalletClient whose account is plan.account
  plan,
  mode: "auto", // "auto" | "sequential" | "batch"
  confirmations: { 56: 3 }, // number or per chain; defaults 1/2/3/1/1 for 1/8453/56/143/10143
  onStep: (i, hash, receipt) => console.log(`tx ${i} confirmed`, hash),
  force: false, // send even if a per-step simulation reverts
  receiptTimeoutMs: 180_000, // per transaction (600_000 for a batch); then CONFIRMATION_TIMEOUT
});
```

What it does:

1. Checks the wallet has an account (`WALLET_NOT_CONNECTED`), that it equals `plan.account`
   (`WALLET_ACCOUNT_MISMATCH`), and that the
   wallet is on `plan.chainId`, calling `switchChain` if not (`CHAIN_NOT_ENABLED` /
   `USER_REJECTED` if that fails).
2. `client.tx.validate(plan)`.
3. **auto:** uses an atomic EIP-5792 batch only when the wallet reports atomic support for the
   chain **and** `client.tx.simulate(plan)` returns `success` for the whole plan. An
   `incomplete` simulation (RPCs without `eth_simulateV1`, such as the public Monad testnet RPC)
   always falls back to sequential.
4. **sequential:** before each step it checks expiry (rebuilding the plan from fresh state if
   needed), simulates that step with `eth_call` (`SIMULATION_FAILED` unless `force`), sends it,
   waits for the receipt plus confirmations, calls `onStep`, and — when the next step has
   `dependsOnPrevious` — rebuilds the remaining steps from fresh state.
5. Parses `result` from receipt events: `sharesOut`, `loanOut`, `sharesReturned`,
   `collateralOut`. `finalPlan` is the last (possibly rebuilt) plan.

Errors (see [Handling errors in your UI](error-handling.md)):

- **Rejected by the wallet:** `USER_REJECTED`.
- **Reverted receipt:** `REVERTED`. The step is replayed at its block to decode the reason.
- **Not confirmed in time:** `CONFIRMATION_TIMEOUT` with `details.pendingHash`. The
  transaction may still land: don't resend it.
- **Cancelled or replaced in the wallet:** `TX_REPLACED`. A speed-up is followed transparently.
- **Not enough native token for gas:** `INSUFFICIENT_GAS_FUNDS`.
- **Part of the plan already landed:** when a failure comes after a transaction was confirmed,
  the error's `details.sentHashes` lists the confirmed transactions.
- **`onStep` throws:** the error is ignored, so a UI bug can't stop a half-executed plan.

The executor never holds keys: every transaction is sent through the wallet client, which
prompts the user or signs according to its own policy.
