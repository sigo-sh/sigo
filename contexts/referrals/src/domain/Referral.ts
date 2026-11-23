/**
 * Referral domain —— HL 推荐返佣的只读投影。见 contexts/referrals/CONTEXT.md、ADR-0172。
 * 三条写路径（Enter Code / Create Code / Claim Rewards）住 SIGLA-1388，本 context 本轮只发布读模型。
 *
 * 金额字段（cumVlm / fees / rewards）全 BigNumber，从 infrastructure 的字符串 wire 值
 * 用 safeBN 转入、直到 application 的格式化函数都不转 number（金融算术铁律）。
 */
import type BigNumber from "bignumber.js";

import type { Address } from "@sigla/shared-kernel";

/**
 * 建立推荐码所需最低累计成交量（HL 官方常量，USD）。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/referrals
 */
export const REFERRAL_CODE_VOLUME_THRESHOLD_USD = 10_000;

export interface ReferredBy {
  readonly referrer: Address;
  readonly code: string;
}

/** 单个被推荐人在 `referrerState.ready` 下的汇总行（Referrals 表一行）。 */
export interface ReferralRow {
  readonly user: Address;
  readonly timeJoinedMs: number;
  /** 该被推荐人累计成交量。 */
  readonly cumVlm: BigNumber;
  /** 该被推荐人自归属以来累计被折扣掉的手续费（"Fees Paid" 列）。 */
  readonly feesPaid: BigNumber;
  /** 推荐人从该被推荐人的成交中累计获得的返佣（"Your Rewards" 列）。 */
  readonly yourRewards: BigNumber;
}

/** Legacy Reward History 单行（`rewardHistory[]`，历史遗留口径，与 `referralStates` 并存）。 */
export interface LegacyRewardRow {
  readonly timeMs: number;
  readonly yourVolume: BigNumber;
  readonly yourReferralVolume: BigNumber;
  readonly totalRewardsEarned: BigNumber;
}

/**
 * 建码后的分成口径，单位**百分数**（10 = 10%）。wire 给的是小数（`referrerKeep: 0.1`），
 * 官方前端 `*100` 展示；本投影在 mapper 里用 BigNumber 换算，壳直接格式化。
 */
export interface ReferralBenefits {
  /** 推荐人从被推荐人手续费里保留的比例（Create Code 文案的 "percent"）。 */
  readonly referrerKeepPercent: BigNumber;
  /** 被推荐人享受的手续费折扣（Create Code 文案的 "discount"）。 */
  readonly referralDiscountPercent: BigNumber;
}

/** `referrerState` 三态联合，1:1 镜像官方 `/info type:referral` 响应判别字段。 */
export type ReferrerState =
  | { readonly stage: "needToCreateCode" }
  | { readonly stage: "needToTrade"; readonly requiredVlm: BigNumber }
  | {
      readonly stage: "ready";
      readonly code: string;
      readonly nReferrals: number;
      readonly rows: readonly ReferralRow[];
      /** wire `benefits` 缺席（常见）时为 undefined，取值走 `resolveReferralBenefits` 回落官方默认。 */
      readonly benefits?: ReferralBenefits | undefined;
    };

/**
 * Enter Code 弹窗的三态判定（供 SIGLA-1388 的写动作弹窗复用，判据见 {@link REFERRAL_CODE_VOLUME_THRESHOLD_USD}）。
 */
export type EnterCodeAvailability =
  | { readonly kind: "bound"; readonly code: string }
  | { readonly kind: "volumeLocked" }
  | { readonly kind: "enterable" };

/** 页头三张统计卡。 */
export interface ReferralStatCards {
  /** 仅 `ready` 阶段有值，其余两态恒 0（尚未建码就没有被推荐人）。 */
  readonly tradersReferred: number;
  /** 历史累计返佣（已领 + 未领）——区别于下面只读「可领」口径的 `claimableRewards`。 */
  readonly rewardsEarned: BigNumber;
  readonly claimableRewards: BigNumber;
}

export interface ReferralOverview {
  readonly referredBy: ReferredBy | null;
  readonly cumVlm: BigNumber;
  readonly stats: ReferralStatCards;
  readonly enterCode: EnterCodeAvailability;
  readonly state: ReferrerState;
  readonly legacyRewardHistory: readonly LegacyRewardRow[];
}
