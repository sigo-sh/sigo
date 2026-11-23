import BigNumber from "bignumber.js";

export interface SourceOrderBookLevel {
  readonly px: string;
  readonly sz: string;
  readonly hasMarker?: boolean | undefined;
}

/** HL 服务端分组档位的累计深度投影；价格与档位身份原样保留。 */
export interface ProjectedOrderBookLevel extends SourceOrderBookLevel {
  readonly total: string;
  readonly totalQuote: string;
}

/** 只补累计 Size/quote total；不改变价格、不合并、不重排服务端档位。 */
export function projectOrderBookDepth(
  levels: ReadonlyArray<SourceOrderBookLevel>,
): ReadonlyArray<ProjectedOrderBookLevel> {
  let total = new BigNumber(0);
  let totalQuote = new BigNumber(0);
  const projected: ProjectedOrderBookLevel[] = [];
  for (const level of levels) {
    const px = new BigNumber(level.px);
    const sz = new BigNumber(level.sz);
    if (!px.isFinite() || !sz.isFinite()) continue;
    total = total.plus(sz);
    totalQuote = totalQuote.plus(px.multipliedBy(sz));
    projected.push({
      px: level.px,
      sz: level.sz,
      ...(level.hasMarker === true ? { hasMarker: true } : {}),
      total: total.toFixed(),
      totalQuote: totalQuote.toFixed(),
    });
  }
  return projected;
}

/** 累计加权均价 VWAP = `totalQuote / total`；无有效深度时返回 0。 */
export function levelAvgPrice(
  level: Pick<ProjectedOrderBookLevel, "total" | "totalQuote">,
): BigNumber {
  const total = new BigNumber(level.total);
  if (!total.isFinite() || total.isLessThanOrEqualTo(0)) return new BigNumber(0);
  return new BigNumber(level.totalQuote).dividedBy(total);
}
