import type BigNumber from "bignumber.js";

import { useLiveProbability, type BinaryPredictionCardView } from "@sigla/prediction";
import { complementPrice, priceToCents } from "@sigla/prediction/shell";

/** 二元卡的「当前」读数——三个值同源同刻，必须一起取，不能各算各的。 */
export interface LiveBinaryView {
  /** Yes 隐含概率 ∈ 0..1（半环 gauge 用）。 */
  readonly yesChance: BigNumber;
  /** Yes 价（美分 0..100）。 */
  readonly yesCents: BigNumber;
  /** No 价（美分 0..100 = (1 − Yes) × 100）。 */
  readonly noCents: BigNumber;
}

/**
 * WS 实时 Yes 概率覆盖 REST 快照；未到价（冷启动）→ 回退快照。
 *
 * 卡片与头条横幅同用：两处都要「概率 + 两侧价」这一组同刻读数，各自手抄会漂
 * （比如只覆盖概率忘了覆盖价，页面上半环与价格就对不上）。
 */
export function useLiveBinaryView(card: BinaryPredictionCardView): LiveBinaryView {
  const liveChance = useLiveProbability(card.yesTokenId);
  if (!liveChance) {
    return { yesChance: card.yesChance, yesCents: card.yesCents, noCents: card.noCents };
  }
  return {
    yesChance: liveChance,
    yesCents: priceToCents(liveChance),
    noCents: priceToCents(complementPrice(liveChance)),
  };
}
