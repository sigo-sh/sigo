import BigNumber from "bignumber.js";

import {
  resolveChaseBoundary,
  type ChaseBoundaryResult,
  type ChaseDistanceUnit,
} from "../../../domain/calculators/chaseBoundary";
import { decideChasePrice } from "../../../domain/calculators/chasePriceDecision";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { Position } from "../../../domain/entities/Position";
import type { ClosePlan } from "../close/closePlan";
import { resolveCloseSize, type CloseAmount } from "../submit/OrderSubmission";
import type { AssessChaseStartInput } from "./chaseStart";

export type ChaseClosePlan = CloseAmount & {
  readonly position: Position;
  readonly market: PerpMarket;
};

export type ChaseCloseInput = Pick<
  AssessChaseStartInput<PerpMarket>,
  "market" | "side" | "size" | "reduceOnly"
>;

export interface ChaseCloseDraftInput {
  readonly position: Position;
  readonly market: PerpMarket;
  readonly bbo:
    { readonly bid: BigNumber | undefined; readonly ask: BigNumber | undefined } | undefined;
  readonly boundaryEnabled: boolean;
  readonly boundaryUnit: ChaseDistanceUnit;
  readonly boundaryValue: string;
}

export interface ChaseCloseDraft {
  readonly boundary: ChaseBoundaryResult;
  readonly currentPrice: BigNumber | null;
}

/** 平仓 Chase 的方向、边界与首腿 maker 价投影；React 壳只负责格式化和渲染。 */
export function resolveChaseCloseDraft(input: ChaseCloseDraftInput): ChaseCloseDraft {
  const side = input.position.isLong ? "sell" : "buy";
  const boundary = resolveChaseBoundary({
    market: input.market,
    side,
    bbo: input.bbo,
    enabled: input.boundaryEnabled,
    unit: input.boundaryUnit,
    value: input.boundaryValue,
  });
  if (input.bbo?.bid === undefined || input.bbo.ask === undefined) {
    return { boundary, currentPrice: null };
  }
  const decision = decideChasePrice({
    market: input.market,
    side,
    bbo: { bid: input.bbo.bid, ask: input.bbo.ask },
    restingPrice: null,
    boundaryPrice: boundary.boundaryPrice === null ? null : new BigNumber(boundary.boundaryPrice),
  });
  return { boundary, currentPrice: decision.kind === "noop" ? null : decision.price };
}

/** 平仓草稿坍缩为 Chase 启动输入；边界与会话守卫由 assessChaseStart 统一处理。 */
export function buildChaseCloseInput(plan: ChaseClosePlan): ChaseCloseInput | null {
  if (plan.position.isFlat) return null;
  const size = resolveCloseSize(plan.position, plan);
  if (size.lte(0)) return null;
  return {
    market: plan.market,
    side: plan.position.isLong ? "sell" : "buy",
    size: plan.market.formatSize(size),
    reduceOnly: true,
  };
}
