import BigNumber from "bignumber.js";

import type { ReferralBenefits, ReferrerState } from "./Referral";

/**
 * 官方默认分成口径（Create Code 弹窗文案的 10% / 4%）。`benefits` 只在 `ready` 阶段才可能出现，
 * 而 Create Code 弹窗开在 `needToCreateCode` 阶段，此时只能取官方前端同款默认值。
 * 来源：官方前端 EnterModal bundle（`N = 10, P = 4`，`ready` 且有 `benefits` 才覆盖），2026-10-13 取证。
 * @see https://hyperliquid.gitbook.io/hyperliquid-docs/referrals
 */
export const DEFAULT_REFERRAL_BENEFITS: ReferralBenefits = {
  referrerKeepPercent: new BigNumber(10),
  referralDiscountPercent: new BigNumber(4),
};

/** 有 wire `benefits` 取 wire，否则回落官方默认。 */
export function resolveReferralBenefits(state: ReferrerState): ReferralBenefits {
  return (state.stage === "ready" ? state.benefits : undefined) ?? DEFAULT_REFERRAL_BENEFITS;
}
