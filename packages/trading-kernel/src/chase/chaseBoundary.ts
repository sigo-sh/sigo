import BigNumber from "bignumber.js";

import type { ChaseMarket, ChaseSide } from "./chasePriceDecision";

export type ChaseDistanceUnit = "percent" | "absolute";

export interface ChaseBoundaryInput {
  readonly market: ChaseMarket;
  readonly side: ChaseSide;
  readonly bbo:
    { readonly bid: BigNumber | undefined; readonly ask: BigNumber | undefined } | undefined;
  readonly enabled: boolean;
  readonly unit: ChaseDistanceUnit;
  readonly value: string;
}

export interface ChaseBoundaryResult {
  readonly boundaryPrice: string | null;
  readonly distanceExceeded: boolean;
  readonly valid: boolean;
}

export interface ConvertChaseDistanceInput {
  readonly market: ChaseMarket | undefined;
  readonly side: ChaseSide;
  readonly bbo:
    { readonly bid: BigNumber | undefined; readonly ask: BigNumber | undefined } | undefined;
  readonly from: ChaseDistanceUnit;
  readonly to: ChaseDistanceUnit;
  readonly value: string;
}

export type ChaseDistanceConversion =
  | { readonly kind: "converted"; readonly value: string }
  | { readonly kind: "preserve" }
  | { readonly kind: "unavailable" };

export interface ChaseBoundaryPreview {
  readonly label: "maxBid" | "minAsk";
  readonly boundaryPrice: string;
}

/** 把买卖方向发布成明确的边界展示语义，React 壳无需自行派生。 */
export function projectChaseBoundaryPreview(
  side: ChaseSide,
  boundaryPrice: string | null,
): ChaseBoundaryPreview | null {
  if (boundaryPrice === null) return null;
  return { label: side === "buy" ? "maxBid" : "minAsk", boundaryPrice };
}

function referencePriceFor(
  side: ChaseSide,
  bbo: ConvertChaseDistanceInput["bbo"],
): BigNumber | undefined {
  return side === "buy" ? bbo?.bid : bbo?.ask;
}

/** 把 Chase 距离换成最多 2 位小数的另一单位表达。 */
export function convertChaseDistance(input: ConvertChaseDistanceInput): ChaseDistanceConversion {
  if (input.from === input.to) return { kind: "preserve" };
  const distance = new BigNumber(input.value);
  const referencePrice = referencePriceFor(input.side, input.bbo);
  if (!distance.isFinite() || distance.lte(0)) return { kind: "preserve" };
  if (!input.market || !referencePrice?.isFinite() || referencePrice.lte(0)) {
    return { kind: "unavailable" };
  }
  const boundaryPrice = resolveChaseBoundary({
    market: input.market,
    side: input.side,
    bbo: input.bbo,
    enabled: true,
    unit: input.from,
    value: input.value,
  }).boundaryPrice;
  if (boundaryPrice === null) return { kind: "preserve" };

  const converted =
    input.to === "absolute"
      ? referencePrice.times(distance).div(100)
      : distance.times(100).div(referencePrice);
  // 换算值由系统生成，采用常规四舍五入让两侧误差对称；用户输入的超位拒键规则不参与换算。
  const value = converted.decimalPlaces(2, BigNumber.ROUND_HALF_UP).toFixed();
  return { kind: "converted", value };
}

/**
 * 启动时把 Chase 距离一次性折为绝对边界价；返回值此后不随 BBO 漂移。
 * 距离留空或 ≤0 按官方口径视为无上限（`boundaryPrice: null`，`valid: true`）——官方前端
 * boundary 折算只在距离非空且为正时才判定，空值直接放行（2026-10-10 抓取
 * `app.hyperliquid-testnet.xyz` bundle `assets/config-B9nbF9py.js`）。BBO 未到仍判 `valid: false`
 * （Place Order 按钮点击期需提示「行情未就绪」）。
 */
export function resolveChaseBoundary(input: ChaseBoundaryInput): ChaseBoundaryResult {
  if (!input.enabled) return { boundaryPrice: null, distanceExceeded: false, valid: true };
  const referencePrice = referencePriceFor(input.side, input.bbo);
  if (!referencePrice || !referencePrice.isFinite()) {
    return { boundaryPrice: null, distanceExceeded: false, valid: false };
  }
  const distance = new BigNumber(input.value);
  if (!distance.isFinite() || distance.lte(0)) {
    return { boundaryPrice: null, distanceExceeded: false, valid: true };
  }
  const absoluteDistance =
    input.unit === "percent" ? referencePrice.times(distance).div(100) : distance;
  const rawBoundary =
    input.side === "buy"
      ? referencePrice.plus(absoluteDistance)
      : referencePrice.minus(absoluteDistance);
  if (rawBoundary.lte(0)) {
    return { boundaryPrice: null, distanceExceeded: true, valid: false };
  }
  return {
    boundaryPrice: input.market.roundToValidTick(rawBoundary, input.side),
    distanceExceeded: absoluteDistance.div(referencePrice).gt("0.05"),
    valid: true,
  };
}
