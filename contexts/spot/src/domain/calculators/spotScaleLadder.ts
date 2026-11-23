import BigNumber from "bignumber.js";

import { floorHlSizeToLot, safeBN } from "@sigla/shared-kernel";
import { SCALE_MAX_ORDERS, SCALE_MAX_SIZE_SKEW } from "@sigla/trading-kernel";

import type { SpotMarket } from "../entities/SpotMarket";

export const SPOT_SCALE_MIN_ORDERS = 2;
/** 单次 ladder 子单数上限：与 perps 共用内核常量（官方前端输入期封顶 100，SIGLA-1127）。 */
export const SPOT_SCALE_MAX_ORDERS = SCALE_MAX_ORDERS;
const SPOT_MIN_NOTIONAL_USDC = new BigNumber(10);

export interface SpotScaleLadderInput {
  /** 本条阶梯的下单方向——逐腿价按它 side-aware 规整（ADR-0134 决策 1）。 */
  readonly side: "buy" | "sell";
  readonly startPrice: string;
  readonly endPrice: string;
  readonly totalOrders: string;
  readonly sizeSkew: string;
  readonly totalSize: string;
}

export interface SpotScaleSuborder {
  readonly price: BigNumber;
  readonly size: BigNumber;
}

export type SpotScaleLadderInvalidField = "range" | "orders" | "sizeSkew" | "totalSize";

export interface SpotScaleLadder {
  readonly valid: boolean;
  readonly numberOfOrders: number;
  readonly priceStep: BigNumber;
  readonly averagePrice: BigNumber;
  readonly suborders: ReadonlyArray<SpotScaleSuborder>;
  readonly belowMinNotional: boolean;
  readonly invalidFields: ReadonlyArray<SpotScaleLadderInvalidField>;
}

function parseOrderCount(raw: string): number {
  if (!/^\d+$/.test(raw)) return 0;
  const count = Number(raw);
  return Number.isSafeInteger(count) && count > 0 && count <= SPOT_SCALE_MAX_ORDERS ? count : 0;
}

/** 以 SpotMarket 的 tick/lot 规则生成可直接提交的 Scale children。 */
export function computeSpotScaleLadder(
  input: SpotScaleLadderInput,
  market: SpotMarket,
): SpotScaleLadder {
  const numberOfOrders = parseOrderCount(input.totalOrders);
  const start = safeBN(input.startPrice);
  const end = safeBN(input.endPrice);
  const sizeSkew = safeBN(input.sizeSkew);
  const totalSize = safeBN(input.totalSize);
  const invalidFields: SpotScaleLadderInvalidField[] = [];

  if (numberOfOrders < SPOT_SCALE_MIN_ORDERS) invalidFields.push("orders");
  if (
    !start.gt(0) ||
    !end.gt(0) ||
    start.eq(end) ||
    !market.isValidPriceTick(input.startPrice) ||
    !market.isValidPriceTick(input.endPrice)
  ) {
    invalidFields.push("range");
  }
  if (!sizeSkew.gt(0) || sizeSkew.gt(SCALE_MAX_SIZE_SKEW)) invalidFields.push("sizeSkew");
  if (!totalSize.gt(0)) invalidFields.push("totalSize");

  if (invalidFields.length > 0) {
    return {
      valid: false,
      numberOfOrders: 0,
      priceStep: new BigNumber(0),
      averagePrice: new BigNumber(0),
      suborders: [],
      belowMinNotional: false,
      invalidFields,
    };
  }

  const lastIndex = numberOfOrders - 1;
  const priceStep = end.minus(start).div(lastIndex);
  const weights = Array.from({ length: numberOfOrders }, (_, index) =>
    sizeSkew.minus(1).times(index).div(lastIndex).plus(1),
  );
  const totalWeight = weights.reduce((sum, weight) => sum.plus(weight), new BigNumber(0));
  const prices = weights.map((_, index) => {
    // 与 perps 的 `scaleLadder` 同一口径（那份有完整论证）：端点锚回 Start / End（躲开
    // (End−Start)/(N−1) 的 BigNumber 残差），中间腿按 side 规整——腿价会真挂上链，归
    // 「协议量化」门（ADR-0134 决策 1）。
    const raw =
      index === 0 ? start : index === lastIndex ? end : start.plus(priceStep.times(index));
    return safeBN(market.roundToValidTick(raw, input.side));
  });
  const averagePrice = prices
    .reduce(
      (sum, price, index) => sum.plus(price.times(weights[index] as BigNumber)),
      new BigNumber(0),
    )
    .div(totalWeight);
  const suborders = weights.map((weight, index) => ({
    price: prices[index] as BigNumber,
    size: floorHlSizeToLot(totalSize.times(weight).div(totalWeight), market.szDecimals),
  }));
  const belowMinNotional = suborders.some(
    ({ price, size }) => size.lte(0) || price.times(size).lt(SPOT_MIN_NOTIONAL_USDC),
  );

  return {
    valid: true,
    numberOfOrders,
    priceStep,
    averagePrice,
    suborders,
    belowMinNotional,
    invalidFields,
  };
}
