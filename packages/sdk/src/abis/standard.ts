import { parseAbi } from "viem";

/**
 * Standard OpenZeppelin v5 errors (IERC20Errors, IERC4626, SafeERC20, Pausable,
 * ReentrancyGuard). Bima's own ABIs don't list deposit-side errors, so these let reverts from
 * the collateral token or the vault's ERC-4626 base decode to a name instead of a bare
 * selector. Decoding is by exact selector, so an error a contract doesn't use never matches.
 */
export const standardErrorsAbi = parseAbi([
  "error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)",
  "error ERC20InvalidSender(address sender)",
  "error ERC20InvalidReceiver(address receiver)",
  "error ERC20InsufficientAllowance(address spender, uint256 allowance, uint256 needed)",
  "error ERC20InvalidApprover(address approver)",
  "error ERC20InvalidSpender(address spender)",
  "error ERC4626ExceededMaxDeposit(address receiver, uint256 assets, uint256 max)",
  "error ERC4626ExceededMaxMint(address receiver, uint256 shares, uint256 max)",
  "error ERC4626ExceededMaxWithdraw(address owner, uint256 assets, uint256 max)",
  "error ERC4626ExceededMaxRedeem(address owner, uint256 shares, uint256 max)",
  "error SafeERC20FailedOperation(address token)",
  "error EnforcedPause()",
  "error ExpectedPause()",
  "error ReentrancyGuardReentrantCall()",
] as const);
