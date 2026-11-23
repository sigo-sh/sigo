import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";
import {
  assessChaseStart,
  countActiveChaseSessions,
  decideChasePrice,
  hasActiveChaseSession,
  resolveChaseBoundary,
  type ChaseBbo,
  type ChaseMarket,
} from "@sigla/trading-kernel";

import type { SpotMarket } from "../../domain/entities/SpotMarket";
import {
  assessSpotOrderDraft,
  type AssessSpotOrderContext,
  type SpotOrderAssessment,
  type SpotOrderDraft,
} from "./SpotOrderAssessment";

export interface ResolveSpotChaseDraftInput {
  readonly draft: SpotOrderDraft;
  readonly context: AssessSpotOrderContext;
  readonly bbo: ChaseBbo | undefined;
  readonly boundary: {
    readonly enabled: boolean;
    readonly unit: "percent" | "absolute";
    readonly value: string;
  };
  /** 本市场（现货）runner 的会话：既计入全局上限，也做同侧去重。 */
  readonly sessions: ReadonlyArray<{
    readonly status: "active" | "completed" | "stopped";
    readonly side: "buy" | "sell";
    readonly market: Pick<ChaseMarket, "chaseKey" | "marketType">;
  }>;
  /** 其他市场（永续）的活跃 Chase 数：只计入全局五单上限，不参与同侧去重。 */
  readonly otherActiveCount: number;
}

/**
 * 追价价由 BBO 折出，不是用户输入：折不出（BBO 未到）⇒ 行情未就绪，而不是「去填价格」。
 */
function bboMissingAsMarketUnavailable(order: SpotOrderAssessment): SpotOrderAssessment {
  if (!order.blockers.includes("missingPrice")) return order;
  const blockers = order.blockers.map((code) => (code === "missingPrice" ? "missingMid" : code));
  return {
    ...order,
    blockers,
    issues: order.issues.map((issue) =>
      issue.code === "missingPrice" ? { code: "missingMid" } : issue,
    ),
  };
}

/**
 * 展示用 Order Value（footer / 确认框 / 预估手续费基数）：官方 Chase 锚 mid，买卖同价，不跟 chase 价
 * （SIGLA-1152，PURR/USDC testnet 实测）。mid 缺席 ⇒ null（不可估算，不回落 chase 价 / mark）。
 * 余额 / $10 最小名义价值 / 提交 vars 仍由 assessment 按 chase 价判，不受此处影响。
 */
function withMidOrderValue(
  order: SpotOrderAssessment,
  mid: string | undefined,
): SpotOrderAssessment {
  const midPx = safeBN(mid ?? "");
  const orderValue =
    order.effectiveSize !== null && midPx.gt(0)
      ? safeBN(order.effectiveSize).multipliedBy(midPx)
      : null;
  return { ...order, orderValue };
}

export function resolveSpotChaseDraft(input: ResolveSpotChaseDraftInput): {
  readonly price: string;
  readonly boundary: ReturnType<typeof resolveChaseBoundary>;
  readonly order: SpotOrderAssessment;
  readonly chase: ReturnType<typeof assessChaseStart<SpotMarket>>;
} {
  const { draft, context, bbo } = input;
  const boundary = resolveChaseBoundary({
    market: context.market,
    side: draft.side,
    bbo,
    ...input.boundary,
  });
  const decision = bbo
    ? decideChasePrice({
        market: context.market,
        side: draft.side,
        bbo,
        restingPrice: null,
        boundaryPrice: boundary.boundaryPrice ? new BigNumber(boundary.boundaryPrice) : null,
      })
    : null;
  const price = decision && decision.kind !== "noop" ? decision.price.toFixed() : "";
  const order = withMidOrderValue(
    bboMissingAsMarketUnavailable(
      assessSpotOrderDraft({ ...draft, orderType: "limit", price, tif: "Gtc" }, context),
    ),
    price === "" ? undefined : context.mid,
  );
  const chaseAssessment = bbo
    ? assessChaseStart({
        market: context.market,
        side: draft.side,
        size: order.effectiveSize ?? "0",
        reduceOnly: false,
        boundary,
        activeCount: countActiveChaseSessions(input.sessions) + input.otherActiveCount,
        hasActiveFor: (marketKey, side) =>
          hasActiveChaseSession(input.sessions, context.market, side),
      })
    : { blockers: [] as const, vars: null };
  const chase = order.canSubmit ? chaseAssessment : { ...chaseAssessment, vars: null };
  return { price, boundary, order, chase };
}
