/** @sigla/referrals/testing —— Referrals context 测试摆设（ADR-0323 §5）。 */

// —— 壳测试的 fake runtime：绑到 `referralRuntimeSlot`，真 hook 跑假 `/info referral` ——
export { createTestReferralRuntime } from "./testing/createTestReferralRuntime";
export type { TestReferralRuntimeOptions } from "./testing/createTestReferralRuntime";
export type { RawReferralResponse } from "./application/referralMappers";
