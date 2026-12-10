# Handling errors in your UI

Everything the SDK throws is a `BimaError` with a stable `code`; see the
[error code table](../errors.md). This guide shows how to turn those errors into what users
see.

## `getErrorInfo`

`getErrorInfo(err)` accepts anything thrown and returns:

| Field                        | Meaning                                                                                                |
| ---------------------------- | ------------------------------------------------------------------------------------------------------ |
| `code`                       | The stable `BimaErrorCode`                                                                             |
| `title`, `message`, `action` | End-user wording (English by default)                                                                  |
| `category`                   | `input`, `state`, `wallet`, `network`, `config` or `internal`                                          |
| `retryable`                  | Repeating the same call unchanged may succeed (`RPC_ERROR`, `ACCOUNTABLE_UNAVAILABLE`, `PLAN_EXPIRED`) |
| `silent`                     | Show nothing: the user cancelled (`USER_REJECTED`) or the request was aborted (`ABORTED`)              |
| `revertName`                 | Decoded custom error, when a contract reverted                                                         |
| `sentHashes`, `pendingHash`  | What already happened on-chain before the failure (see below)                                          |
| `error`                      | The normalized `BimaError`                                                                             |

```ts
import { getErrorInfo } from "@bima-labs/vaults-sdk";

try {
  const plan = await bima.tx.deposit({ vaultId, account, amount });
  await executePlan({ client: bima, walletClient, plan });
} catch (e) {
  const info = getErrorInfo(e);
  if (info.silent) return;
  showToast({
    title: info.title,
    description: `${info.message} ${info.action}`,
    retry: info.retryable,
  });
}
```

For amount errors (`BELOW_MIN_DEPOSIT`, `ABOVE_MAX_DEPOSIT`, `INSUFFICIENT_BALANCE`,
`ABOVE_OUTSTANDING`, `BELOW_MIN_REDEEM`, `INVALID_REMAINDER`, `INVALID_AMOUNT`), `message` is
the builder's own message, which includes the amount, e.g. "Minimum deposit is 0.01 WETH".
Reverts with a known custom error get a plain-language message (`REVERT_MESSAGES`).

## Translating or rewording

Override any code with an object or a function. A function receives the `BimaError` (amounts in
`details`, with `symbol` and `decimals`) and the defaults:

```ts
import { formatAmount, getErrorInfo } from "@bima-labs/vaults-sdk";

const messages = {
  DEPOSIT_CLOSED: { title: "Dépôts fermés", message: "Ce coffre n'accepte plus de dépôts." },
  BELOW_MIN_DEPOSIT: (e) => {
    const d = e.details as { minDeposit: bigint; symbol: string; decimals: number };
    return { message: `Dépôt minimum : ${formatAmount(d.minDeposit, d.decimals)} ${d.symbol}` };
  },
};

const info = getErrorInfo(err, { messages });
```

## Forms: plan errors vs. quotes

- **`client.quote.*` / `useBimaQuote`:** use these to show what the user gets while they type.
  Quotes never fail on business rules; they throw only for bad input (`INVALID_AMOUNT`) or
  transport errors.
- **`client.tx.*` / `useBimaPlan`:** use these to validate. A plan error with `category: "input"`
  belongs next to the amount field. With `category: "state"` (e.g. `DEPOSIT_CLOSED`), disable
  the action instead.

## Partial execution

A plan can have several transactions (approve, then deposit). When `executePlan` fails after
sending some of them, the error's `details` (and `getErrorInfo`) carry:

- `sentHashes`: transactions that confirmed successfully. Refresh balances and rebuild the
  plan. Its approval step will now be gone, so don't resend it.
- `pendingHash`: on `CONFIRMATION_TIMEOUT`, the transaction (or EIP-5792 batch id) is still
  pending and may yet land. **Never resend it automatically.** Show the hash with an explorer
  link and refresh later. The timeout is `receiptTimeoutMs` (default 180 s per transaction,
  600 s per batch).

`TX_REPLACED` means the user cancelled or replaced a sent transaction from the wallet. A
speed-up (same transaction, higher fee) is followed automatically and isn't an error.

## Wallet errors

| Code                      | Typical UI                                                              |
| ------------------------- | ----------------------------------------------------------------------- |
| `WALLET_NOT_CONNECTED`    | Show "Connect wallet"                                                   |
| `WALLET_ACCOUNT_MISMATCH` | "Switch to 0x… in your wallet", or rebuild the plan for the new account |
| `WALLET_DISCONNECTED`     | Prompt to reconnect                                                     |
| `INSUFFICIENT_GAS_FUNDS`  | "Add ETH / BNB / MON for gas"                                           |
| `USER_REJECTED`           | Nothing (`silent`)                                                      |

## React

`useBimaExecute()` exposes `errorInfo` next to `error`. Every query hook's `error` is a
`BimaError`, so you can call `getErrorInfo(query.error)`.

## Monitoring

`hooks.onError` receives transport errors as they happen. In your error reporting, group by
`code` and include `details`. They hold no keys or signatures, only addresses, amounts and
hashes.
