/** @sigla/account/testing —— Account context 测试摆设（ADR-0323 §5）：壳测试经它摆会话，不 mock 包根。 */
export {
  createTestAccountContext,
  createTestSessionWallet,
  createTestTradingSigner,
  TEST_AGENT_ADDRESS,
  TEST_MASTER_ADDRESS,
  TestAccountProvider,
} from "./headless/testing/TestAccountProvider";
export type {
  TestAccountOptions,
  TestAccountProviderProps,
  TestTradingSignerOptions,
} from "./headless/testing/TestAccountProvider";

// —— 测试摆设 re-export ——
export { createTradingWriteAction } from "./domain/trading-write/tradingWriteAction";
export { AccountSwitchError } from "./application/saved-accounts/accountSwitcher";
export { AccountTypeSwitchRejectedError } from "./domain/accountTypeSwitch";
export { ChainSwitchError, SigningPolicyRejectedError } from "./domain/walletError";
export { SESSION_STATE_KINDS } from "./domain/onboarding";
export { UnresolvedWriteAttempts } from "./application/UnresolvedWriteAttempts";
export { SAVED_ACCOUNT_LIMIT } from "./domain/saved-accounts/savedAccount";
export { deviceAgentStorageKey } from "./infrastructure/agent-keys/deviceAgentSource";
