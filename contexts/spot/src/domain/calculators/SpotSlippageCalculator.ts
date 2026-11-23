/**
 * Spot 市价单预估滑点 —— 可见部分吃档加权均价相对 mid 的偏离 × `size / 可见部分成交量`。
 *
 * Spot 与 perps 共用 Hyperliquid 官方前端同一摘要口径（深度够时系数 = 1；吃穿 l2Book 可见深度
 * ——每侧至多 20 档——时线性外推、不封顶，SIGLA-1099，出处见 perps `SlippageCalculator`）。
 * 盘口与市场订阅属于不同 context，因此在 spot context 保留自己的纯 calculator，避免 UI 直接做金融算术。
 */
import BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "@sigla/shared-kernel";

/** 可见成交量低于此值视同吃不到（官方前端同阈值，印 N/A；我方 null → 空态）。 */
const MIN_FILLED = new BigNumber("1e-6");

export interface SpotSlippageBookLevel {
  readonly px: string;
  readonly sz: string;
}

/** 按档位顺序吃满 `target` 即止；吃不满时 `filled < target`。脏档（safeBN 把非数折成 0）按非正跳过。 */
function walkBook(
  levels: ReadonlyArray<SpotSlippageBookLevel>,
  target: BigNumber,
): { readonly notional: BigNumber; readonly filled: BigNumber } {
  let remaining = target;
  let notional = new BigNumber(0);
  let filled = new BigNumber(0);

  for (const level of levels) {
    const px = safeBN(level.px);
    const sz = safeBN(level.sz);
    if (px.lte(0) || sz.lte(0)) continue;

    const take = BigNumber.min(sz, remaining);
    notional = notional.plus(px.multipliedBy(take));
    filled = filled.plus(take);
    remaining = remaining.minus(take);
    if (remaining.lte(0)) break;
  }

  return { notional, filled };
}

/** size / mid 非正（含非数，safeBN 折 0）、可见成交量 < 1e-6（空盘口 / 档位全脏） → null（UI 空态）；吃穿可见深度时线性外推。 */
export function estimateSpotSlippageRatio(params: {
  readonly levels: ReadonlyArray<SpotSlippageBookLevel>;
  readonly size: Numeric;
  readonly mid: Numeric;
}): BigNumber | null {
  const mid = safeBN(params.mid);
  if (mid.lte(0)) return null;
  const size = safeBN(params.size);
  if (size.lte(0)) return null;

  const { notional, filled } = walkBook(params.levels, size);
  if (filled.lt(MIN_FILLED)) return null;

  const averageFillPrice = notional.dividedBy(filled);
  return averageFillPrice.minus(mid).dividedBy(mid).abs().multipliedBy(size).dividedBy(filled);
}
