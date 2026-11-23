/**
 * 永续下单票的写侧意图坍缩（`assessOrderDraft` 的私有零件）：可提交草稿 → `OrderDraftVars`，
 * 随单 TP/SL 草稿 → HL `normalTpsl` 子单意图。前置：裁决已无问题。
 */
import { safeBN } from "@sigla/shared-kernel";
import {
  ATTACHED_TPSL_MAX_SLIPPAGE_BPS,
  computeTwapSchedule,
  TRIGGER_MARKET_MAX_SLIPPAGE_BPS,
} from "@sigla/trading-kernel";

import { amountToTriggerPrice } from "../../../domain/calculators";
import { computeMarketLimitPrice } from "../../../domain/calculators/marketOrder";
import { isTrailingStop, triggerSpec } from "../../../domain/calculators/orderDraftSelectors";
import { resolveTrailingRetracement } from "../../../domain/calculators/trailingStop";
import { computeTriggerLimitPrice } from "../../../domain/calculators/triggerOrder";
import type { OrderDraft } from "../../../domain/value-objects/orderDraftTypes";
import type { AttachedTpslLeg, OrderDraftVars } from "../../../domain/value-objects/orderIntent";
import type { AttachedTpslDirectionRequirement } from "../../../domain/value-objects/orderIssue";
import { resolveOrderSize } from "../submit/OrderSubmission";
import type { AssessOrderContext } from "./assessOrderDraft";
import { attachedTpslEntryPrice } from "./tpslBinding";
import { resolveTwapAdvanced } from "./twapAdvanced";

/** 一条填了但填错的腿：有 `requirement` = 站错边（含 Gain / Loss = 0），无 = 非正值 / 无法量化。 */
export interface AttachedTpslLegFault {
  readonly kind: AttachedTpslLeg["kind"];
  readonly requirement?: AttachedTpslDirectionRequirement;
}

interface AttachedTpslBuildResult {
  readonly legs: ReadonlyArray<AttachedTpslLeg>;
  /** 按腿给出填错的原因；两腿都错则两条都在，顺序 tp → sl。 */
  readonly faults: ReadonlyArray<AttachedTpslLegFault>;
}

function directionRequirement(
  kind: AttachedTpslLeg["kind"],
  side: OrderDraft["side"],
): AttachedTpslDirectionRequirement {
  if (kind === "tp") return side === "buy" ? "tpBuyAboveEntry" : "tpSellBelowEntry";
  return side === "buy" ? "slBuyBelowEntry" : "slSellAboveEntry";
}

/**
 * 将下单区 TP/SL 草稿坍缩成 HL `normalTpsl` 子单意图。
 * 保护价以退出方向计算固定 10% 滑点；子单真正触发仍由 HL mark price 负责。
 */
export function buildAttachedTpsl(
  draft: OrderDraft,
  ctx: AssessOrderContext,
  entryPrice: string,
  size: string,
): AttachedTpslBuildResult {
  const { market } = ctx;
  if (!draft.tpsl.enabled) return { legs: [], faults: [] };
  const entry = safeBN(entryPrice);
  const entryUsable = entry.isFinite() && entry.gt(0);

  const legs: AttachedTpslLeg[] = [];
  const faults: AttachedTpslLegFault[] = [];

  for (const kind of ["tp", "sl"] as const) {
    const source = kind === "tp" ? draft.tpsl.tpInputSource : draft.tpsl.slInputSource;
    const unit = draft.tpsl.amountUnit;
    const amount = kind === "tp" ? draft.tpsl.tpGain : draft.tpsl.slLoss;
    const trigger = kind === "tp" ? draft.tpsl.tpTriggerPrice : draft.tpsl.slTriggerPrice;
    if (source === "amount" ? amount === "" : trigger === "") continue;
    // 入场价不可用时无从换算 / 判向：填了的腿都算非法（空腿照旧跳过）。
    if (!entryUsable) {
      faults.push({ kind });
      continue;
    }
    const rawTrigger =
      source === "amount"
        ? amountToTriggerPrice(amount, {
            kind,
            side: draft.side,
            entry: entryPrice,
            leverage: ctx.leverage,
            sizeAsset: size,
            unit,
          })
        : safeBN(trigger);

    if (!rawTrigger.isFinite() || rawTrigger.lte(0)) {
      faults.push({ kind });
      continue;
    }

    // TP/SL 触发价会真挂上链（归「协议量化」门，ADR-0134 决策 1），且子单是**退出方向**的
    // reduce-only 单——规整方向随子单自己的 side，不是父单的 draft.side。
    const exitSide = draft.side === "buy" ? "sell" : "buy";
    let triggerPrice: string;
    try {
      triggerPrice = market.roundToValidTick(rawTrigger, exitSide);
    } catch {
      faults.push({ kind });
      continue;
    }
    const triggerBN = safeBN(triggerPrice);
    const directionValid =
      kind === "tp"
        ? draft.side === "buy"
          ? triggerBN.gt(entry)
          : triggerBN.lt(entry)
        : draft.side === "buy"
          ? triggerBN.lt(entry)
          : triggerBN.gt(entry);
    if (!triggerBN.isFinite() || triggerBN.lte(0) || !market.isValidPriceTick(triggerPrice)) {
      faults.push({ kind });
      continue;
    }
    if (!directionValid) {
      faults.push({ kind, requirement: directionRequirement(kind, draft.side) });
      continue;
    }

    // 父单 buy 的退出方向是 sell，保护价向下；反向亦然。attached OCO 固定 10%。
    legs.push({
      kind,
      triggerPrice,
      limitPrice: computeMarketLimitPrice(
        market,
        exitSide,
        triggerPrice,
        ATTACHED_TPSL_MAX_SLIPPAGE_BPS,
      ),
      isMarket: true,
    });
  }

  return { legs, faults };
}

/** 构建写侧意图（前置：blockers 为空）。 */
export function buildVars(draft: OrderDraft, ctx: AssessOrderContext): OrderDraftVars {
  const { market, mid } = ctx;
  const size = resolveOrderSize(draft, ctx);

  if (draft.tab === "market") {
    const attachedTpsl = buildAttachedTpsl(
      draft,
      ctx,
      attachedTpslEntryPrice(draft, mid),
      size,
    ).legs;
    return {
      kind: "market",
      market,
      side: draft.side,
      size,
      slippageBps: ctx.maxSlippageBps,
      // blockers 已挡 missingMid，此处必有
      mid: mid as string,
      reduceOnly: draft.reduceOnly,
      ...(attachedTpsl.length > 0 ? { attachedTpsl } : {}),
    };
  }

  if (draft.tab === "twap") {
    // minutes 由运行时长草稿派生（blockers 已挡 invalidTwapDuration，此处 totalMinutes 必合法）。
    const schedule = computeDraftTwapSchedule(draft, ctx.calculateTwapSchedule);
    const advanced = resolveTwapAdvanced(draft, ctx);
    return {
      kind: "twap",
      market,
      side: draft.side,
      size,
      minutes: schedule.totalMinutes,
      randomize: draft.twapRandomize,
      reduceOnly: draft.reduceOnly,
      ...(advanced.trigger ? { trigger: advanced.trigger } : {}),
      ...(advanced.priceBound ? { priceBound: advanced.priceBound } : {}),
    };
  }

  if (draft.tab === "scale") {
    // 阶梯由 computeScaleLadder 在提交层（submitScale）派生；intent 只携原始区间参数 + 总量。
    // size = 分批总量（resolveOrderSize），各子单量由 skew 在拆分时分配。
    return {
      kind: "scale",
      market,
      side: draft.side,
      size,
      totalOrders: draft.scaleTotalOrders,
      startPrice: draft.scaleStartPrice,
      endPrice: draft.scaleEndPrice,
      sizeSkew: draft.scaleSizeSkew,
      tif: draft.tif,
      reduceOnly: draft.reduceOnly,
    };
  }

  if (isTrailingStop(draft.tab)) {
    // blockers 已挡非法回撤 / 非法激活价，此处两者必合法。
    const retracement = resolveTrailingRetracement({
      value: draft.trailingRetracement,
      unit: draft.trailingRetracementUnit,
    });
    if (retracement === null) throw new Error("Invalid trailing retracement");
    return {
      kind: "trailingStop",
      market,
      side: draft.side,
      size,
      retracement,
      activationPrice: draft.trailingActivationEnabled
        ? market.roundToValidTick(draft.trailingActivationPrice, draft.side)
        : null,
      reduceOnly: draft.reduceOnly,
    };
  }

  if (draft.tab === "chase") {
    return {
      kind: "chase",
      market,
      side: draft.side,
      size,
      reduceOnly: draft.reduceOnly,
      boundaryPrice: ctx.chase?.boundaryFor(draft.side).boundaryPrice ?? null,
    };
  }

  const spec = triggerSpec(draft.tab);
  if (spec !== null) {
    // 独立条件单（grouping na、可独立开新仓）。market 类触发后以保护限价成交、limit 类用用户输入价。
    const limitPrice = spec.isMarket
      ? computeTriggerLimitPrice(
          market,
          draft.side,
          draft.triggerPrice,
          TRIGGER_MARKET_MAX_SLIPPAGE_BPS,
        )
      : market.roundToValidTick(draft.price, draft.side);
    return {
      kind: "trigger",
      market,
      side: draft.side,
      size,
      triggerPrice: market.roundToValidTick(draft.triggerPrice, draft.side),
      limitPrice,
      isMarket: spec.isMarket,
      tpsl: spec.tpsl,
      reduceOnly: draft.reduceOnly,
    };
  }

  // limit 直接使用草稿的单一 TIF 事实源。
  const attachedTpsl = buildAttachedTpsl(draft, ctx, draft.price, size).legs;
  return {
    kind: "limit",
    market,
    side: draft.side,
    size,
    price: market.roundToValidTick(draft.price, draft.side),
    tif: draft.tif,
    reduceOnly: draft.reduceOnly,
    ...(attachedTpsl.length > 0 ? { attachedTpsl } : {}),
  };
}

export const computeDraftTwapSchedule = (draft: OrderDraft, calculate = computeTwapSchedule) =>
  calculate({
    days: draft.twapRunningDays,
    hours: draft.twapRunningHours,
    minutes: draft.twapRunningMinutes,
  });
