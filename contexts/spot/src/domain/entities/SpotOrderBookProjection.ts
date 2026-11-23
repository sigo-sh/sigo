import { projectOrderBook, type OrderBookProjection } from "@sigla/shared-kernel";

export { projectSpotBbo, projectSpotSpread } from "./SpotSpread";
export type { SpotSpreadMetrics } from "./SpotSpread";

interface RawOrderBookLevel {
  readonly px: string;
  readonly sz: string;
}

/** 将 spot L2 档位投影为平台统一的累计深度读模型。 */
export function projectSpotOrderBook(
  bids: ReadonlyArray<RawOrderBookLevel>,
  asks: ReadonlyArray<RawOrderBookLevel>,
  depth: number,
): OrderBookProjection {
  return projectOrderBook(bids, asks, depth);
}
