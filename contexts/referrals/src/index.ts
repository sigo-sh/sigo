// @sigla/referrals — Referrals context。Published Language 见 ./CONTEXT.md、决策见 ADR-0172。
// 出口纪律(ADR-0049 / ADR-0323 §5)：`.` 门只出类型、`use*` hook、`*Provider` 与壳装配
// (`create*Runtime` / `*RuntimeSlot`)；排序 / 归一化 / 判定公式留在 domain / application，取数 / 持态的
// 读模型 hook 在此，纯判定经 `/shell` 交给壳。React 只进 `headless/`；两壳直接消费，无渲染器 JSX 故无 web.ts。测试摆设走 `/testing`。
// 读模型(SIGLA-1364) + 三条写动作(SIGLA-1388：Enter/Create Code、Claim Rewards)。

// ── headless hooks ────────────────────────────────────────────────────────────
export { useReferral, useRefreshReferral } from "./headless/hooks/useReferral";
export {
  useReferralCodeInput,
  useReferralTables,
  type ReferralTables,
} from "./headless/hooks/useReferralReadModels";
export { ReferralRuntimeProvider } from "./headless/providers/ReferralRuntimeProvider";
export { createReferralRuntime } from "./headless/providers/referralRuntime";
export type { ReferralRuntime, ReferralRuntimeDeps } from "./headless/providers/referralRuntime";
export {
  useClaimRewardsAction,
  useCreateCodeAction,
  useEnterCodeAction,
  type ReferralWriteAction,
  type ReferralWriteBlocker,
} from "./headless/actions/useReferralWriteActions";
export { referralRuntimeSlot, useReferralRuntime } from "./headless/providers/referralRuntimeSlot";

// ── 类型 ──────────────────────────────────────────────────────────────────────
export type { ReferralOverviewReader } from "./application/referralReadProjection";
export type {
  LegacyRewardRowSort,
  LegacyRewardRowSortKey,
  ReferralRowSort,
  ReferralRowSortKey,
  SortDirection,
  TableSort,
} from "./application/referralSort";
export type {
  RawReferralResponse,
  RawReferralRowState,
  RawRewardHistoryEntry,
  RawReferrerState,
} from "./application/referralMappers";
export type { JoinInviteView } from "./domain/joinInvite";
export type { SetReferrerErrorKind } from "./domain/referralErrors";
export type {
  EnterCodeAvailability,
  LegacyRewardRow,
  ReferralOverview,
  ReferralRow,
  ReferralBenefits,
  ReferralStatCards,
  ReferredBy,
  ReferrerState,
} from "./domain/Referral";
export type {
  ReferralCommandResult,
  ReferralExchangeClient,
} from "./infrastructure/ReferralCommandRepository";
export type { ReferralInfoClient } from "./infrastructure/ReferralInfoRepository";
