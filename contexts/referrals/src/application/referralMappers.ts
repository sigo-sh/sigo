/**
 * raw HL wire → referral 读模型的边界归一化投影（ADR-0009）。
 * 本层定义自有 raw 入参形状（消费字段），不直接 import SDK 的 `ReferralResponse` 类型——
 * 同 staking 的 stakingMappers 模式；infrastructure 的 `ReferralInfoClient` 返回结构满足这些形状。
 *
 * `benefits`（referrerKeep / referralDiscount，Create Code 弹窗文案用）只在 `ready` 阶段、且
 * 官方可选地出现（SIGLA-1388 起消费）；wire 是小数（0.1），投影成百分数（10）。
 */
import { safeBN, type Address } from "@sigla/shared-kernel";

import { resolveEnterCodeAvailability } from "../domain/enterCodeAvailability";
import type {
  LegacyRewardRow,
  ReferralBenefits,
  ReferralOverview,
  ReferralRow,
  ReferredBy,
  ReferrerState,
} from "../domain/Referral";
import { DEFAULT_REFERRAL_BENEFITS } from "../domain/referralBenefits";

export interface RawReferralRowState {
  readonly cumVlm: string;
  readonly cumRewardedFeesSinceReferred: string;
  readonly cumFeesRewardedToReferrer: string;
  readonly timeJoined: number;
  readonly user: Address;
}

/** `referrerState` 三态联合，字段形状对齐官方 `/info type:referral`（@nktkas/hyperliquid 0.33.1 `ReferralResponse`）。 */
export interface RawReferralBenefits {
  readonly referrerKeep: string | number;
  readonly referralDiscount?: string | number | undefined;
}

export type RawReferrerState =
  | { readonly stage: "needToCreateCode" }
  | { readonly stage: "needToTrade"; readonly data: { readonly required: string } }
  | {
      readonly stage: "ready";
      readonly data: {
        readonly code: string;
        readonly nReferrals: number;
        readonly referralStates: readonly RawReferralRowState[];
        readonly benefits?: RawReferralBenefits | undefined;
      };
    };

export interface RawRewardHistoryEntry {
  readonly earned: string;
  readonly vlm: string;
  readonly referralVlm: string;
  readonly time: number;
}

export interface RawReferralResponse {
  readonly referredBy: { readonly referrer: Address; readonly code: string } | null;
  readonly cumVlm: string;
  readonly unclaimedRewards: string;
  readonly claimedRewards: string;
  readonly referrerState: RawReferrerState;
  readonly rewardHistory: readonly RawRewardHistoryEntry[];
}

function mapReferredBy(raw: RawReferralResponse["referredBy"]): ReferredBy | null {
  return raw ? { referrer: raw.referrer, code: raw.code } : null;
}

function mapReferralRow(raw: RawReferralRowState): ReferralRow {
  return {
    user: raw.user,
    timeJoinedMs: raw.timeJoined,
    cumVlm: safeBN(raw.cumVlm),
    feesPaid: safeBN(raw.cumRewardedFeesSinceReferred),
    yourRewards: safeBN(raw.cumFeesRewardedToReferrer),
  };
}

/** 官方：`benefits` 在则取 `referrerKeep*100`；`referralDiscount` 可缺，缺则回落默认折扣。 */
function mapBenefits(raw: RawReferralBenefits | undefined): ReferralBenefits | undefined {
  if (raw === undefined) return undefined;
  return {
    referrerKeepPercent: safeBN(raw.referrerKeep).times(100),
    referralDiscountPercent:
      raw.referralDiscount === undefined
        ? DEFAULT_REFERRAL_BENEFITS.referralDiscountPercent
        : safeBN(raw.referralDiscount).times(100),
  };
}

function mapReferrerState(raw: RawReferrerState): ReferrerState {
  if (raw.stage === "needToCreateCode") return { stage: "needToCreateCode" };
  if (raw.stage === "needToTrade") {
    return { stage: "needToTrade", requiredVlm: safeBN(raw.data.required) };
  }
  return {
    stage: "ready",
    code: raw.data.code,
    nReferrals: raw.data.nReferrals,
    rows: raw.data.referralStates.map(mapReferralRow),
    benefits: mapBenefits(raw.data.benefits),
  };
}

function mapLegacyRewardHistory(raw: readonly RawRewardHistoryEntry[]): LegacyRewardRow[] {
  return raw.map((entry) => ({
    timeMs: entry.time,
    yourVolume: safeBN(entry.vlm),
    yourReferralVolume: safeBN(entry.referralVlm),
    totalRewardsEarned: safeBN(entry.earned),
  }));
}

/**
 * `rewardsEarned`（统计卡「Rewards Earned」）= `claimedRewards + unclaimedRewards`。
 * 官方 info 响应没有单独的「历史累计返佣」字段，取两者之和即生涯累计；
 * 「Claimable Rewards」卡只读 `unclaimedRewards`（Claim 按钮清空的就是它）。
 */
export function mapReferralOverview(raw: RawReferralResponse): ReferralOverview {
  const referredBy = mapReferredBy(raw.referredBy);
  const cumVlm = safeBN(raw.cumVlm);
  const state = mapReferrerState(raw.referrerState);
  const unclaimedRewards = safeBN(raw.unclaimedRewards);
  const claimedRewards = safeBN(raw.claimedRewards);
  return {
    referredBy,
    cumVlm,
    state,
    enterCode: resolveEnterCodeAvailability(referredBy, cumVlm),
    stats: {
      tradersReferred: state.stage === "ready" ? state.nReferrals : 0,
      rewardsEarned: unclaimedRewards.plus(claimedRewards),
      claimableRewards: unclaimedRewards,
    },
    legacyRewardHistory: mapLegacyRewardHistory(raw.rewardHistory),
  };
}
