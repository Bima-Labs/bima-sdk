# Error codes

Every error the SDK throws is a `BimaError` with a stable `code`. That includes cancellations
(`ABORTED`) and wallet problems. Branch on `code`, never on `message`.

- `details` carries structured context: amounts as `bigint` (with `symbol` and `decimals` so you
  can format them), the failing read, the revert selector, and so on.
- `err.category` and `err.retryable` tell a UI how to react.
- `isBimaError(e, code?)` is a type guard.

To show an error to end users, use `getErrorInfo(err)`. See
[Handling errors in your UI](guides/error-handling.md).

Category: `input` the user can fix it · `state` the vault or position doesn't allow it now ·
`wallet` · `network` · `config` · `internal`. **Retry** means repeating the same call unchanged
may succeed.

| Code                       | Category | Retry | Thrown when                                                                                                                                         | What to do                                                        |
| -------------------------- | -------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| **Config and environment** |          |       |                                                                                                                                                     |                                                                   |
| `INVALID_CONFIG`           | config   | no    | `createBimaVaults` config fails validation (unknown chain, bad URL, no chain enabled, no `fetch`), or a hook is used outside `<BimaVaultsProvider>` | Fix the config                                                    |
| `CHAIN_NOT_ENABLED`        | config   | no    | A call targets a chain with no RPC in `config.rpc`, or the wallet couldn't switch to the plan's chain                                               | Add an RPC / ask the user to switch                               |
| `WRONG_ENVIRONMENT`        | config   | no    | A chain or vault of the other environment is used (e.g. testnet on a mainnet client)                                                                | Use a client for that environment                                 |
| **Vault lookup**           |          |       |                                                                                                                                                     |                                                                   |
| `VAULT_NOT_FOUND`          | state    | no    | Unknown or malformed vault id, a vault hidden by `maxTermDays`, or one that failed verification                                                     | Refresh the list                                                  |
| `VAULT_UNVERIFIED`         | state    | no    | On-chain state is inconsistent with a known vault (e.g. unknown loan state)                                                                         | Treat the vault as unavailable                                    |
| **Input**                  |          |       |                                                                                                                                                     |                                                                   |
| `INVALID_ADDRESS`          | input    | no    | `account` isn't a valid non-zero address; `onlyMine` without `account`; a `"max"` redeem quote without `account`                                    | Fix the input                                                     |
| `INVALID_AMOUNT`           | input    | no    | Amount is empty, negative, zero, non-numeric, has more fraction digits than the token's decimals, or exceeds uint256                                | Fix the input                                                     |
| **Deposit**                |          |       |                                                                                                                                                     |                                                                   |
| `DEPOSIT_CLOSED`           | state    | no    | Status isn't `deposit-open`                                                                                                                         | Hide the action                                                   |
| `BELOW_MIN_DEPOSIT`        | input    | no    | Amount < `terms.minDeposit`                                                                                                                         | Show the minimum (`details.minDeposit`)                           |
| `ABOVE_MAX_DEPOSIT`        | input    | no    | Amount > `vault.maxDeposit(account)` (0 when paused, closed or full)                                                                                | Show the maximum (`details.maxDeposit`)                           |
| `INSUFFICIENT_BALANCE`     | input    | no    | Not enough collateral (deposit), loan token (repay) or shares (redeem with an explicit amount)                                                      | Show the balance                                                  |
| **Claim**                  |          |       |                                                                                                                                                     |                                                                   |
| `CLAIM_NOT_OPEN`           | state    | no    | Not `ongoing && funded && isClaimAllowed` (older escrows without `isClaimAllowed()` are treated as not allowed)                                     | Hide the action                                                   |
| `NOTHING_TO_CLAIM`         | state    | no    | `escrow.pending(account) == 0`                                                                                                                      | Hide the action                                                   |
| **Repay**                  |          |       |                                                                                                                                                     |                                                                   |
| `REPAY_NOT_OPEN`           | state    | no    | Repay needs `Repaid`, or ongoing and matured. Also thrown by `redeem` when the user owes and neither repay nor redeem is open                       | Show `deadlines.maturesAt`                                        |
| `NOTHING_TO_REPAY`         | state    | no    | `escrow.loanClaimed(account) == 0`                                                                                                                  | Hide the action                                                   |
| `ABOVE_OUTSTANDING`        | input    | no    | Repay amount > what's owed                                                                                                                          | Cap at `details.owed` (or use `"max"`)                            |
| **Redeem**                 |          |       |                                                                                                                                                     |                                                                   |
| `REDEEM_NOT_OPEN`          | state    | no    | Not `Repaid`, `Rejected` or `InDefaultClaims`, and nothing to repay first                                                                           | Hide the action                                                   |
| `NOTHING_TO_REDEEM`        | state    | no    | No redeemable shares                                                                                                                                | Hide the action                                                   |
| `BELOW_MIN_REDEEM`         | input    | no    | Shares < `max(minRedeem, 10_000)` raw units                                                                                                         | Show the minimum                                                  |
| `INVALID_REMAINDER`        | input    | no    | Shares left after redeeming would be > 0 but < `minRedeem`                                                                                          | Redeem everything or leave ≥ `minRedeem`                          |
| **Plans**                  |          |       |                                                                                                                                                     |                                                                   |
| `PLAN_EXPIRED`             | state    | yes   | Block time is past `plan.expiresAt` (built + 120 s)                                                                                                 | Rebuild the plan                                                  |
| `PLAN_TAMPERED`            | internal | no    | `validate` found a mismatch (target, spender, receiver, calldata, chain, value, step order, expiry field, unknown vault)                            | Discard the plan and rebuild it                                   |
| **Wallet**                 |          |       |                                                                                                                                                     |                                                                   |
| `WALLET_NOT_CONNECTED`     | wallet   | no    | No wallet / no account on the wallet client, or the wallet hasn't authorized the account or method (EIP-1193 4100)                                  | Ask the user to connect                                           |
| `WALLET_ACCOUNT_MISMATCH`  | wallet   | no    | The wallet's active account isn't `plan.account`                                                                                                    | Ask the user to switch account (or rebuild for the new one)       |
| `WALLET_DISCONNECTED`      | wallet   | no    | The wallet lost its connection (EIP-1193 4900 / 4901)                                                                                               | Ask the user to reconnect                                         |
| `INSUFFICIENT_GAS_FUNDS`   | wallet   | no    | The account can't pay for gas in the chain's native token                                                                                           | Ask the user to top up ETH / BNB / MON                            |
| **Execution**              |          |       |                                                                                                                                                     |                                                                   |
| `SIMULATION_FAILED`        | state    | no    | The executor's simulation of a step (or the whole batch) reverted. `details.revert` holds the decoded revert                                        | Show the decoded revert (`getErrorInfo(e).revertName`)            |
| `REVERTED`                 | state    | no    | A contract reverted (simulation or mined receipt). `details: { errorName?, selector, args?, hash?, outOfGas? }`                                     | Show `errorName` if present                                       |
| `USER_REJECTED`            | wallet   | no    | The user or wallet rejected the request (EIP-1193 4001)                                                                                             | No-op (`getErrorInfo(e).silent`)                                  |
| `CONFIRMATION_TIMEOUT`     | network  | no    | A sent transaction (or batch) wasn't confirmed within `receiptTimeoutMs`. `details.pendingHash` is the hash or batch id                             | **Don't resend.** Track `pendingHash`, then refresh               |
| `TX_REPLACED`              | wallet   | no    | The user cancelled or replaced a sent transaction in the wallet (a speed-up is followed, not an error). `details.replacedBy`                        | Refresh and rebuild                                               |
| **Transport**              |          |       |                                                                                                                                                     |                                                                   |
| `RPC_ERROR`                | network  | yes   | An RPC request failed or a vault's state couldn't be read                                                                                           | Retry; check the RPC                                              |
| `ACCOUNTABLE_UNAVAILABLE`  | network  | yes   | Accountable unreachable after one retry, timed out (10 s), or returned an HTTP error, with no cached registry to serve                              | Retry later; cached registries are served `stale: true` meanwhile |
| `ACCOUNTABLE_BAD_RESPONSE` | internal | no    | Accountable returned invalid JSON or an unexpected shape                                                                                            | Report it; the nightly check alerts on this too                   |
| **Lifecycle**              |          |       |                                                                                                                                                     |                                                                   |
| `ABORTED`                  | internal | no    | The caller's `AbortSignal` fired. `cause` is the signal's reason                                                                                    | No-op (`getErrorInfo(e).silent`)                                  |

Builders check preconditions **in the order listed per action** and throw the first failure.
Quotes (`client.quote.*`) never check preconditions: they throw only input, lookup and transport
errors.

## Partial execution

Any error thrown by `executePlan` after at least one transaction was sent carries the
following in `details`:

- `sentHashes`: confirmed, successful transactions.
- `pendingHash`: a transaction or batch that was sent but not yet confirmed.

When `sentHashes` is non-empty, part of the plan has landed. For example, an approval
confirmed and the user then rejected the deposit. Refresh state and rebuild; don't resend the
confirmed steps. The React `useBimaExecute` hook invalidates vault queries after any outcome.

## Decoded contract errors

- **Bima:** `RedeemNotAllowed`, `ExceedsMaxRedeem`, `InsufficientShares`, `InsufficientAmount`,
  `InsufficientLiquidity`, `ExceedsRedeemLimit`, `NoRedeemRequest`, `SharesNotTransferable`
  (vault); `RepayNotAllowed`, `NothingToRepay`, `AlreadyRepaid`, `ExceedsOutstanding`,
  `InsufficientAmount`, `LoanNotOngoing` (escrow).
- **Standard OpenZeppelin v5** (decoded when a token or the vault's ERC-4626 base uses them):
  - `ERC20InsufficientBalance`, `ERC20InsufficientAllowance`, `ERC20Invalid*`
  - `ERC4626ExceededMax{Deposit,Mint,Withdraw,Redeem}`
  - `SafeERC20FailedOperation`, `EnforcedPause`, `ExpectedPause`, `ReentrancyGuardReentrantCall`
- **Solidity built-ins:** `Error(string)` and `Panic(uint256)` reverts are decoded too.
- **Anything else** keeps its raw 4-byte `selector`.

When a mined transaction reverts, the executor replays it at its block to recover the reason.
This is best effort; `outOfGas: true` is set when the receipt used all its gas.
