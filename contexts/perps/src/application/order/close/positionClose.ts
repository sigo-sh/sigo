/**
 * positionClose —— 单仓平仓票的纯核（CONTEXT.md「平仓票」；市价 / 限价 / Chase / Trailing 四模式共用）。
 *
 * 草稿只有三格（数量串 + 百分比编辑 buffer + 限价串）；lot 对齐的可平量、estPnl、min-notional、
 * 价格合法性、写命令与**唯一的可提交裁决**都从「草稿 × 模式定价」派生。两壳与成品写动作读同一份
 * 裁决，不再各自拼 plan / command（此前 web 传 lot 对齐串、mobile 传原始输入串，限价合法性
 * web 判 tick、mobile 只判 >0——两个 owner）。
 *
 * - 数量是 selected close amount 的金融真值；百分比只是它的整数投影，不反向覆盖手填的合法 lot。
 * - 模式（market / limit / chase / trailing）是打开面的 UI 选择，作为定价输入传入；草稿跨模式保留。
 * - 成交价口径：市价 = caller 给的参考价（web mid / mobile mark，各壳既有口径）、限价 = 合法委托价、
 *   Chase = 首腿 maker 价、Trailing = mark（触发后市价成交，近似）；无效则 undefined → estPnl=null。
 */
import { safeBN } from "@sigla/shared-kernel";

import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { Position } from "../../../domain/entities/Position";
import type { ChaseOrderVars, PlaceOrderVars } from "../../../domain/value-objects/orderIntent";
import type { OrderDraftBlocker } from "../../../domain/value-objects/orderIssue";
import {
  resolveCloseVerdict,
  resolveTrailingStopCloseVerdict,
  type CloseBlocker,
  type ResolveTrailingStopCloseVerdictInput,
} from "../../position/closeVerdict";
import { buildChaseCloseInput, type ChaseCloseDraft } from "../chase/chaseClose";
import { assessChaseStart } from "../chase/chaseStart";
import type { PerpsOrderReceipt } from "../submit/orderFeedback";
import { closeSizeFromPct } from "../submit/OrderSubmission";
import { acceptsOrderSizePercentInput } from "../ticket/OrderInputPolicy";
import { computeClosePlanFromSize, pctFromSize, type ClosePlan } from "./closePlan";
import { buildLimitCloseVars } from "./limitClose";
import { buildMarketCloseVars } from "./marketClose";
import { buildTrailingStopCloseVars } from "./trailingStopClose";

export interface PositionCloseDraft {
  /** 平仓数量输入串（编辑保留原始串；滑块 / 百分比联动时回填 lot 对齐值）。 */
  readonly sizeText: string;
  /** 百分比数字框编辑 buffer；空串不改变 selected close amount。 */
  readonly percentageText: string;
  /** 限价串（仅 limit 模式参与裁决；跨模式保留）。 */
  readonly price: string;
}

export type PositionCloseIntent =
  /** 滑块选百分比 → 回填 lot 对齐数量 + 规整百分比。 */
  | { readonly type: "selectPercent"; readonly percent: number }
  /** 编辑百分比串：非法串忽略；空串只更新 buffer；合法串保留原串并同步数量（不回写投影）。 */
  | { readonly type: "editPercent"; readonly raw: string }
  /** 百分比框失焦 → 回落为当前 selected size 的整数投影。 */
  | { readonly type: "resetPercent" }
  /** 编辑数量串 → 保留原始串 + 反算百分比。 */
  | { readonly type: "editSize"; readonly raw: string }
  /** 编辑限价串。 */
  | { readonly type: "editPrice"; readonly price: string };

export interface PositionCloseContext {
  readonly position: Position;
  readonly market: PerpMarket;
}

/** Trailing 平仓的回撤 / 激活价输入（UI 状态归壳，裁决与命令同源于它）。 */
export type TrailingCloseParams = Omit<ResolveTrailingStopCloseVerdictInput, "plan" | "market">;

export type PositionClosePricing =
  | { readonly mode: "market"; readonly mid: string | undefined }
  | { readonly mode: "limit" }
  | {
      readonly mode: "chase";
      readonly chase: ChaseCloseDraft;
      /** perps + spot 活跃 Chase 会话数（跨 context 计数由 caller 合并）。 */
      readonly activeCount: number;
      readonly hasActiveFor: (coin: string, side: "buy" | "sell") => boolean;
    }
  | {
      readonly mode: "trailing";
      /** 标记价：触发后是市价平仓、成交价未知，min-notional 与 estPnl 以它近似。 */
      readonly mark: string | undefined;
      readonly trailing: TrailingCloseParams;
    };

export type PositionCloseBlocker = CloseBlocker | OrderDraftBlocker;

export type PositionCloseCommand =
  | { readonly kind: "order"; readonly vars: PlaceOrderVars }
  | { readonly kind: "chase"; readonly vars: ChaseOrderVars };

export type PositionCloseVerdict =
  | { readonly canSubmit: true; readonly command: PositionCloseCommand }
  | { readonly canSubmit: false; readonly reason: PositionCloseBlocker };

export interface PositionCloseAssessment {
  readonly plan: ClosePlan;
  /** selected size 的整数百分比投影（0~100，供滑块）。 */
  readonly pct: number;
  /** 限价串非空但不合法（≤0 或不在 HL tick 上）——供输入框标红。 */
  readonly priceInvalid: boolean;
  readonly verdict: PositionCloseVerdict;
}

/** 成品写动作的结果 = 交易写回执（ADR-0187）：普通平仓单与 Chase 启动同一信封，壳只呈现。 */
export type PositionCloseResult = PerpsOrderReceipt;

/** 已落地（平仓单被受理 / Chase 已启动）——壳据此关窗。 */
export function isPositionCloseLanded(result: PositionCloseResult): boolean {
  return result.status === "accepted";
}

export function initialPositionCloseDraft(ctx: PositionCloseContext): PositionCloseDraft {
  return {
    sizeText: ctx.market.formatSizeForInput(closeSizeFromPct(ctx.position, 100)),
    percentageText: "100",
    price: "",
  };
}

function pctOf(sizeText: string, ctx: PositionCloseContext): number {
  const plan = computeClosePlanFromSize(ctx.position, ctx.market, sizeText, undefined);
  return pctFromSize(ctx.position.absSize, plan.sizeStr);
}

function selectPercent(
  draft: PositionCloseDraft,
  percent: number,
  ctx: PositionCloseContext,
): PositionCloseDraft {
  const sizeText = ctx.market.formatSizeForInput(closeSizeFromPct(ctx.position, percent));
  return { ...draft, sizeText, percentageText: String(pctOf(sizeText, ctx)) };
}

export function reducePositionClose(
  draft: PositionCloseDraft,
  intent: PositionCloseIntent,
  ctx: PositionCloseContext,
): PositionCloseDraft {
  switch (intent.type) {
    case "selectPercent":
      return selectPercent(draft, intent.percent, ctx);
    case "editPercent":
      if (!acceptsOrderSizePercentInput(intent.raw)) return draft;
      if (intent.raw === "") return { ...draft, percentageText: "" };
      // 编辑期保留用户键入串（`2` 就是 `2`），Size 跟随换算；规整回投影只在失焦 resetPercent。
      return {
        ...draft,
        sizeText: ctx.market.formatSizeForInput(closeSizeFromPct(ctx.position, Number(intent.raw))),
        percentageText: intent.raw,
      };
    case "resetPercent":
      return { ...draft, percentageText: String(pctOf(draft.sizeText, ctx)) };
    case "editSize":
      return { ...draft, sizeText: intent.raw, percentageText: String(pctOf(intent.raw, ctx)) };
    case "editPrice":
      // 键入期接纳门：非法键入串草稿不变（与 perpsOrderTicketReducer.priceInputDecision 同范式）
      return ctx.market.acceptsPriceInput(intent.price) ? { ...draft, price: intent.price } : draft;
  }
}

function isValidLimitPrice(price: string, market: PerpMarket): boolean {
  return safeBN(price).gt(0) && market.isValidPriceTick(price);
}

function fillPriceFor(
  draft: PositionCloseDraft,
  ctx: PositionCloseContext,
  pricing: PositionClosePricing,
): string | undefined {
  switch (pricing.mode) {
    case "market":
      return pricing.mid;
    case "limit":
      return isValidLimitPrice(draft.price, ctx.market) ? draft.price : undefined;
    case "chase":
      return pricing.chase.currentPrice?.toFixed();
    case "trailing":
      return pricing.mark;
  }
}

function orderCommand(vars: PlaceOrderVars | null): PositionCloseVerdict {
  return vars === null
    ? { canSubmit: false, reason: "noPosition" }
    : { canSubmit: true, command: { kind: "order", vars } };
}

/** 裁决顺序：可平量 → 价 / 回撤 → 部分平仓 min-notional（closeVerdict）→ 写命令能否成形。 */
function resolveVerdict(
  draft: PositionCloseDraft,
  ctx: PositionCloseContext,
  pricing: PositionClosePricing,
  plan: ClosePlan,
): PositionCloseVerdict {
  const { position, market } = ctx;
  const size = plan.sizeStr;
  switch (pricing.mode) {
    case "market": {
      const verdict = resolveCloseVerdict({ mode: "market", plan, mid: pricing.mid });
      if (!verdict.canSubmit) return verdict;
      return orderCommand(
        pricing.mid === undefined
          ? null
          : buildMarketCloseVars({ position, market, size, mid: pricing.mid }),
      );
    }
    case "limit": {
      const validLimitPrice = isValidLimitPrice(draft.price, market);
      const verdict = resolveCloseVerdict({ mode: "limit", plan, validLimitPrice });
      if (!verdict.canSubmit) return verdict;
      return orderCommand(buildLimitCloseVars({ position, market, size, price: draft.price }));
    }
    case "chase": {
      const verdict = resolveCloseVerdict({ mode: "chase", plan, chaseDraft: pricing.chase });
      if (!verdict.canSubmit) return verdict;
      const chaseInput = buildChaseCloseInput({ position, market, size });
      const assessment =
        chaseInput === null
          ? null
          : assessChaseStart({
              ...chaseInput,
              boundary: pricing.chase.boundary,
              activeCount: pricing.activeCount,
              hasActiveFor: pricing.hasActiveFor,
            });
      const vars = assessment?.vars;
      return vars === undefined || vars === null
        ? { canSubmit: false, reason: assessment?.blockers[0] ?? "noPosition" }
        : { canSubmit: true, command: { kind: "chase", vars } };
    }
    case "trailing": {
      const { trailing } = pricing;
      const verdict = resolveTrailingStopCloseVerdict({ plan, market, ...trailing });
      if (!verdict.canSubmit) return verdict;
      // 回撤 / 激活价一律从同一份 trailing 输入派生：裁决与命令同源，未勾激活价恒 wire null。
      return orderCommand(
        buildTrailingStopCloseVars({
          position,
          market,
          size,
          retracement: trailing.retracement,
          retracementUnit: trailing.retracementUnit,
          activationPrice: trailing.activationEnabled ? trailing.activationPrice : null,
        }),
      );
    }
  }
}

export function assessPositionClose(
  draft: PositionCloseDraft,
  ctx: PositionCloseContext,
  pricing: PositionClosePricing,
): PositionCloseAssessment {
  const plan = computeClosePlanFromSize(
    ctx.position,
    ctx.market,
    draft.sizeText,
    fillPriceFor(draft, ctx, pricing),
  );
  return {
    plan,
    pct: pctFromSize(ctx.position.absSize, plan.sizeStr),
    priceInvalid: draft.price !== "" && !isValidLimitPrice(draft.price, ctx.market),
    verdict: resolveVerdict(draft, ctx, pricing, plan),
  };
}
