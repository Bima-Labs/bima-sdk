# @bima-labs/vaults-sdk-react

## 0.1.1

### Patch Changes

- fa33b4c: Support wagmi 3: the `wagmi` peer range is now `^2.0.0 || ^3.0.0`. `useBimaExecute` is tested
  against real wagmi 2 and 3 with wagmi's mock connector.

## 0.1.0

### Minor Changes

- 82954b0: Initial release (0.1.0): Accountable discovery with on-chain verification, live vault status and
  the four partner filters, user positions, deposit/claim/repay/redeem plans with simulation and
  validation, the `/viem` executor, and React hooks.
- 300cfeb: Quotes and production error handling.

  - `client.quote.{deposit,claim,repay,redeem}`: read-only expected amounts at one block, with no
    pass/fail checks. React: `useBimaQuote` (debounced, keeps the previous quote while loading).
  - Every thrown error is now a `BimaError`:
    - Aborts throw `ABORTED`, not the signal's reason.
    - The React provider throws `INVALID_CONFIG`.
    - A missing wallet throws `WALLET_NOT_CONNECTED`.
  - New codes:
    - `WALLET_NOT_CONNECTED`
    - `WALLET_ACCOUNT_MISMATCH` (was `INVALID_ADDRESS` in the executor)
    - `WALLET_DISCONNECTED`
    - `INSUFFICIENT_GAS_FUNDS`
    - `CONFIRMATION_TIMEOUT`
    - `TX_REPLACED`
    - `ABORTED`
  - `BimaError.category` and `.retryable`; `getErrorInfo(err, { messages })` gives end-user
    wording (overridable per code); `isRetryable`, `ERROR_CODE_META`, `DEFAULT_ERROR_TEXT`,
    `REVERT_MESSAGES`.
  - Executor changes:
    - Errors carry `details.sentHashes` / `details.pendingHash` after a partial execution.
    - New `receiptTimeoutMs` option.
    - Cancelled or replaced transactions throw `TX_REPLACED`; speed-ups are followed.
    - Failed mined transactions are replayed to decode the revert reason.
    - A throwing `onStep` no longer aborts execution.
    - `useBimaExecute` exposes `errorInfo`.
  - Standard OpenZeppelin v5 errors (ERC-20, ERC-4626, SafeERC20, Pausable, ReentrancyGuard) are
    decoded; `standardErrorsAbi` is exported.
  - Builder amount errors include `symbol` and `decimals` in `details`.

### Patch Changes

- 52c778f: Licensed under MIT (Copyright (c) 2026 Bima Labs). Both packages now ship a `LICENSE` file.
- Updated dependencies [82954b0]
- Updated dependencies [52c778f]
- Updated dependencies [300cfeb]
  - @bima-labs/vaults-sdk@0.1.0
