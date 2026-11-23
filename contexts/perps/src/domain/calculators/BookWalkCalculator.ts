/**
 * BookWalkCalculator —— 盘口 walk 出**清算价（clearing price）**：吃档吃到满量为止，
 * 返回**最后成交那一档**的价（不是加权均价——加权均价是滑点口径，见 SlippageCalculator）。
 *
 * 用途：预估强平价的 `totalNtlPos = clearingPx × |净仓|`（SIGLA-97 / ADR-0101）。官方前端
 * 估算器就是这么取名义价值的——用 mid / 限价会在**大单 / 薄盘口**时把 tier 选取、初始保证金
 * 地板、维持保证金三条路径一起带偏。
 *
 * 官方 bundle 反混淆（`main.804cf997.js` 内联匿名函数，出处见
 * `.scratch/sigla-66-liquidation-estimator/FINDINGS.md`）：
 *
 * ```js
 * const levels = isBuy ? book.asks : book.bids
 * const bound  = limitPx ?? slippagePrice(mid, isBuy, maxSlippage)
 * let ntl = 0, filled = 0
 * for (const { sz, px } of levels) {
 *   if (isBuy ? px > bound : px < bound) break        // 越过限价 / 滑点边界即停
 *   if (filled + sz >= size) return { clearingPx: px } // 吃满：最后一档价
 *   filled += sz; ntl += sz * px
 * }
 * return { clearingPx: bound }                         // 吃不满：剩余量按 bound 计价
 * ```
 *
 * 官方同时返回 `orderNtl`（本单名义价值），本仓暂无 caller ⇒ 不实现（YAGNI）。
 * 全程 BigNumber（价格 × 数量属金融算术，不豁免）。
 */
import BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "@sigla/shared-kernel/server";

/** 盘口单档（px/sz 字符串，对齐 l2Book 解码产物 `RawLevel`）。 */
export interface BookWalkLevel {
  readonly px: string;
  readonly sz: string;
}

export interface BookWalkInput {
  /** 吃单侧档位（buy 吃 asks 由低到高 / sell 吃 bids 由高到低）。 */
  readonly levels: ReadonlyArray<BookWalkLevel>;
  /** 吃单量（base coin）；reduce-only 场景传**钳过的有效量**（官方传的就是 effSize）。 */
  readonly size: Numeric;
  /** 价格边界：限价单 = 用户限价，市价单 = 滑点保护价。越过即停，吃不满时剩余量按它计价。 */
  readonly bound: Numeric;
  readonly isBuy: boolean;
}

/**
 * 吃档到满量为止，返回最后成交那一档的价；越界 / 吃不满 → `bound`。
 *
 * `bound` 非正（用户正在输入 / 清空限价）时返回 `null`——拿 0 当边界会让 clearing 恒 0、
 * 名义价值整条归零，印出一个看着像真的的错数。
 */
export function walkClearingPrice(input: BookWalkInput): BigNumber | null {
  const bound = safeBN(input.bound);
  if (bound.isNaN() || bound.lte(0)) return null;

  const target = safeBN(input.size);
  if (target.isNaN()) return null;

  let filled = new BigNumber(0);
  for (const level of input.levels) {
    const px = safeBN(level.px);
    const sz = safeBN(level.sz);
    if (px.isNaN() || sz.isNaN() || px.lte(0) || sz.lte(0)) continue;
    if (input.isBuy ? px.gt(bound) : px.lt(bound)) break;
    if (filled.plus(sz).gte(target)) return px;
    filled = filled.plus(sz);
  }
  return bound;
}
