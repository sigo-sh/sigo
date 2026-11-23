import BigNumber from "bignumber.js";

import type { OutcomeSlot } from "../entities/OutcomeQuestion";

const ONE = new BigNumber(1);

/** 展示概率逐侧读取各自的 markPx；某侧缺失不从另一侧补数。 */
export function outcomeSideChance(
  slot: Pick<OutcomeSlot, "yesChance" | "noChance">,
  binarySide: 0 | 1,
): BigNumber | undefined {
  return binarySide === 0 ? slot.yesChance : slot.noChance;
}

/** 隐含赔率 = 1 / chance；chance 缺失或非正 → undefined（不可派生有效赔率，不杜撰）。 */
export function outcomeMultiplier(chance: BigNumber | undefined): BigNumber | undefined {
  if (chance === undefined || chance.lte(0)) return undefined;
  return ONE.div(chance);
}

/**
 * 按均价买入、该侧获胜时的潜在回报率（小数，0.85 = +85%）= 1 / price − 1。
 *
 * 每份结算 1 quoteToken（HIP-4 settleFraction ∈ {0,1}），故回报与下单额无关，只取决于均价；
 * 均价缺失、非有限或非正 → undefined。
 */
export function outcomePotentialReturn(price: BigNumber | undefined): BigNumber | undefined {
  if (price === undefined || !price.isFinite() || price.lte(0)) return undefined;
  return ONE.div(price).minus(ONE);
}

/**
 * 单个 slot 的 24h 成交量 = Yes coin + No coin 两侧之和（交易页逐 slot 与选择器口径）。
 * 任一侧未知（实时市场数据未到）→ undefined，不当 0 算。
 */
export function outcomeSlotVolume24h(slot: {
  readonly volume24h: BigNumber | undefined;
  readonly noVolume24h: BigNumber | undefined;
}): BigNumber | undefined {
  if (slot.volume24h === undefined || slot.noVolume24h === undefined) return undefined;
  return slot.volume24h.plus(slot.noVolume24h);
}

/**
 * 浏览列表 footer 与排序共用的量 = 各 active slot **side 0（Yes coin）** 24h 量之和，不含 No 侧。
 * 任一 slot 未知（实时市场数据未到）→ undefined。
 *
 * 对齐官方 `/outcomes` 的组内排序口径（客户端行为观察，SIGLA-970 FINDINGS §3：按 side 0 量降序
 * 逆序对 0，按两侧之和 48）。与选择器的双侧口径（{@link outcomeSlotVolume24h}）是两回事。
 */
export function outcomeFeedVolume24h(
  slots: ReadonlyArray<{ readonly volume24h: BigNumber | undefined }>,
): BigNumber | undefined {
  let sum = new BigNumber(0);
  for (const slot of slots) {
    if (slot.volume24h === undefined) return undefined;
    sum = sum.plus(slot.volume24h);
  }
  return sum;
}

/** 选择器的市场级 24h quote volume = 各 active slot 两侧合计；任一 slot 未知 → undefined。 */
export function outcomeSelectorVolume24h(
  slots: ReadonlyArray<Pick<OutcomeSlot, "volume24h" | "noVolume24h">>,
): BigNumber | undefined {
  let sum = new BigNumber(0);
  for (const slot of slots) {
    const volume = outcomeSlotVolume24h(slot);
    if (volume === undefined) return undefined;
    sum = sum.plus(volume);
  }
  return sum;
}
