/** @sigla/users/testing —— Users context 测试摆设（ADR-0323 §5）：壳测试经它摆会话 / 公开读，不 mock 包根。 */

// —— 壳测试的 fake runtime：绑到 `userRuntimeSlot`，真 hook 跑假会话 ——
export {
  createTestPublicUserSource,
  createTestUserRuntime,
  TEST_USER_API_ORIGIN,
  TEST_USER_WALLET_ADDRESS,
  testReadyUserSnapshot,
  testUserProfile,
  TestUserRuntimeProvider,
} from "./headless/testing/createTestUserRuntime";
export type {
  TestPublicUserSourceOptions,
  TestUserRuntime,
  TestUserRuntimeOptions,
  TestUserRuntimeProviderProps,
  TestUserSessionController,
} from "./headless/testing/createTestUserRuntime";

// —— 测试摆设 re-export：断言缓存 key / 作用域判据 / 进程级 store / e2e 手机替身解码待签载荷 ——
export { AVATAR_MAX_BYTES, DEFAULT_AVATAR } from "./domain/userRules";
export {
  opsTotpCodeAt,
  OPS_TOTP_DIGITS,
  OPS_TOTP_PERIOD_SECONDS,
  OPS_TOTP_WINDOW_STEPS,
} from "./domain/operators/opsCredentials";
export { decodePhoneSignPayload } from "./domain/sign-requests/phoneSignPayload";
export { publicUserQueryKeys } from "./headless/hooks/publicUserQuery";
export { userFlowScopeAfterRead } from "./application/session/userFlowScope";
export {
  WATCHED_TRADERS_STORAGE_KEY,
  watchedTradersStore,
} from "./application/favorites/watchedTraders";
