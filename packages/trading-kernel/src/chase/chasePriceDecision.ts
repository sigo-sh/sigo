import BigNumber from "bignumber.js";

import type { Numeric } from "@sigla/shared-kernel";

export type ChaseSide = "buy" | "sell";

export interface ChaseMarket {
  readonly chaseKey: string;
  readonly displayName: string;
  readonly marketType: "perp" | "spot";
  readonly szDecimals: number;
  readonly priceMaxDecimals: number;
  /** 门 1「镜像权威值」：只读展示（HALF_UP）。chase 的展示值走这里，进 wire 的价不走。 */
  formatOfficialPrice(value: Numeric): string;
  /** 同上，带千分位。 */
  formatOfficialPriceFormatted(value: Numeric): string;
  formatSize(value: Numeric): string;
  formatSizeFormatted(value: Numeric): string;
  /** 门 2「协议量化」：进 wire 的价必经，`side` 必填——buy → floor / sell → ceil。 */
  roundToValidTick(value: Numeric, side: ChaseSide): string;
}

export interface ChaseBbo {
  readonly bid: BigNumber;
  readonly ask: BigNumber;
}

export interface ChasePriceDecisionInput {
  readonly market: ChaseMarket;
  readonly side: ChaseSide;
  readonly bbo: ChaseBbo;
  readonly restingPrice: BigNumber | null;
  readonly boundaryPrice: BigNumber | null;
}

export type ChasePriceDecision =
  | { readonly kind: "noop" }
  | { readonly kind: "place"; readonly price: BigNumber }
  | { readonly kind: "reprice"; readonly price: BigNumber };

function oneTickTowardSpread(market: ChaseMarket, best: BigNumber, side: ChaseSide): BigNumber {
  const minimumStep = new BigNumber(10).pow(-market.priceMaxDecimals);
  const moved = side === "buy" ? best.plus(minimumStep) : best.minus(minimumStep);
  return new BigNumber(market.roundToValidTick(moved, side === "buy" ? "sell" : "buy"));
}

function assertValidPrice(name: string, price: BigNumber | null): void {
  if (price !== null && (!price.isFinite() || price.lte(0))) {
    throw new RangeError(`${name} must be finite and positive`);
  }
}

/**
 * 镜像官方 Chase 的单轮定价规则；只决策，不产生任何下单副作用。
 * Chase 的浏览器运行语义：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types
 * 定价原型：官方 web bundle 模块 98594（bundle hash 会轮换，取证见
 * .scratch/chase-order-type/FINDINGS.md）。
 */
export function decideChasePrice(input: ChasePriceDecisionInput): ChasePriceDecision {
  const { market, side, bbo, restingPrice, boundaryPrice } = input;
  assertValidPrice("bbo.bid", bbo.bid);
  assertValidPrice("bbo.ask", bbo.ask);
  assertValidPrice("restingPrice", restingPrice);
  assertValidPrice("boundaryPrice", boundaryPrice);
  const best = side === "buy" ? bbo.bid : bbo.ask;

  if (restingPrice !== null && (side === "buy" ? best.lte(restingPrice) : best.gte(restingPrice))) {
    return { kind: "noop" };
  }

  const stepped = oneTickTowardSpread(market, best, side);
  const candidate =
    side === "buy" ? (stepped.lt(bbo.ask) ? stepped : best) : stepped.gt(bbo.bid) ? stepped : best;
  const price =
    boundaryPrice === null
      ? candidate
      : side === "buy"
        ? BigNumber.minimum(candidate, boundaryPrice)
        : BigNumber.maximum(candidate, boundaryPrice);

  if (restingPrice === null) return { kind: "place", price };
  return price.eq(restingPrice) ? { kind: "noop" } : { kind: "reprice", price };
}
