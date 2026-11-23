import BigNumber from "bignumber.js";

import { decideChasePrice } from "@sigla/trading-kernel";

import type { PerpsBbo } from "../entities/OrderBookProjection";
import type { PerpMarket } from "../entities/PerpMarket";
import type { OrderSide } from "../value-objects/orderDraftTypes";

export { decideChasePrice } from "@sigla/trading-kernel";
export type {
  ChaseBbo,
  ChaseMarket,
  ChasePriceDecision,
  ChasePriceDecisionInput,
} from "@sigla/trading-kernel";

/**
 * 下单面板「当前追价价」：尚无挂单时，Chase 首腿会挂出的那个价（已按 side 对齐 tick）。
 * BBO 任一侧未到 / 裁决为 noop ⇒ null：调用方整体降级为不可估算，绝不回落 mark。
 */
export function quoteChaseEntryPrice(input: {
  readonly market: PerpMarket;
  readonly side: OrderSide;
  readonly bbo: PerpsBbo | undefined;
  readonly boundaryPrice: string | null;
}): string | null {
  const { bbo } = input;
  if (bbo?.bid === undefined || bbo.ask === undefined) return null;
  const decision = decideChasePrice({
    market: input.market,
    side: input.side,
    bbo: { bid: bbo.bid, ask: bbo.ask },
    restingPrice: null,
    boundaryPrice: input.boundaryPrice === null ? null : new BigNumber(input.boundaryPrice),
  });
  return decision.kind === "noop" ? null : decision.price.toFixed();
}
