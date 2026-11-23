/**
 * TradingView 快捷下单的纯决策核。
 *
 * 图表只提供浮点 raw price；本模块在进入 UI/写路径前统一完成 HL tick 规整、
 * Mark 方向判断与独立 OrderDraft 构造，避免 Web 壳复制金融规则。
 */
import { safeBN } from "@sigla/shared-kernel";

import {
  summarizeOrderConfirmation,
  type OrderConfirmation,
  type OrderConfirmationFeeRates,
} from "../../../domain/calculators/orderConfirmationSummary";
import { orderFeeRates } from "../../../domain/calculators/orderFeeRates";
import type { AccountSummary } from "../../../domain/entities/AccountSummary";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { MarginMode } from "../../../domain/entities/Position";
import type {
  OrderDraft,
  OrderSide,
  OrderTypeTab,
} from "../../../domain/value-objects/orderDraftTypes";
import type { PlaceOrderVars } from "../../../domain/value-objects/orderIntent";
import type { OrderDraftBlocker } from "../../../domain/value-objects/orderIssue";
import { assessOrderDraft } from "./assessOrderDraft";

export type QuickOrderSelection =
  | {
      readonly status: "ready";
      readonly price: string;
      readonly displayPrice: string;
      readonly side: OrderSide;
      readonly breakoutSide: OrderSide;
    }
  | {
      readonly status: "equal" | "marketUnavailable";
      readonly price: string;
      readonly displayPrice: string;
    }
  | { readonly status: "invalid" };

export type QuickOrderTicketMode = "limit" | "triggerLimit" | "triggerMarket";

export interface QuickOrderTicket {
  readonly mode: QuickOrderTicketMode;
  readonly side: OrderSide;
  readonly amount: string;
  readonly price: string;
  readonly triggerPrice: string;
}

export type QuickOrderAction = "limit" | "takeMarket" | "create";

/**
 * 判不出方向时的兜底 side：价格规整（`resolveQuickOrderSelection`）与草稿方向
 * （`createQuickOrderTicket`）**必须同一个值**，否则回填价与提交价会静默分叉。
 */
const QUICK_ORDER_FALLBACK_SIDE: OrderSide = "buy";

/**
 * 价格高于 Mark → Sell，低于 Mark → Buy；突破单方向相反。
 * side 确定后按该 side 的 HL tick 舍入，菜单展示与实际提交共用同一价格。
 *
 * 缺 mark / 价等于 mark 这两条支路判不出方向，按 {@link QUICK_ORDER_FALLBACK_SIDE} 规整——
 * 回填值与提交值仍是同一个数（合法 tick 上再规整是恒等变换，ADR-0134 决策 1）。
 */
export function resolveQuickOrderSelection(
  market: PerpMarket,
  rawPrice: string,
  markPrice: string | undefined,
): QuickOrderSelection {
  const raw = safeBN(rawPrice);
  if (raw.lte(0)) return { status: "invalid" };

  const mark = safeBN(markPrice);
  if (markPrice === undefined || mark.lte(0)) {
    const price = market.roundToValidTick(raw, QUICK_ORDER_FALLBACK_SIDE);
    return {
      status: "marketUnavailable",
      price,
      displayPrice: market.formatOfficialPriceFormatted(price),
    };
  }

  if (raw.eq(mark)) {
    const price = market.roundToValidTick(raw, QUICK_ORDER_FALLBACK_SIDE);
    return { status: "equal", price, displayPrice: market.formatOfficialPriceFormatted(price) };
  }

  const side: OrderSide = raw.gt(mark) ? "sell" : "buy";
  const price = market.roundToValidTick(raw, side);
  if (safeBN(price).eq(mark)) {
    return { status: "equal", price, displayPrice: market.formatOfficialPriceFormatted(price) };
  }

  return {
    status: "ready",
    price,
    displayPrice: market.formatOfficialPriceFormatted(price),
    side,
    breakoutSide: side === "buy" ? "sell" : "buy",
  };
}

/** 根据 side × trigger/mark 方向选择 HL 要求的 TP/SL tab。 */
export function resolveQuickTriggerTab(
  side: OrderSide,
  isMarket: boolean,
  triggerPrice: string,
  markPrice: string | undefined,
): Extract<OrderTypeTab, "stopLimit" | "stopMarket" | "takeLimit" | "takeMarket"> | null {
  const trigger = safeBN(triggerPrice);
  const mark = safeBN(markPrice);
  if (markPrice === undefined || trigger.lte(0) || mark.lte(0) || trigger.eq(mark)) return null;

  const triggerAbove = trigger.gt(mark);
  const isStop = side === "buy" ? triggerAbove : !triggerAbove;
  if (isStop) return isMarket ? "stopMarket" : "stopLimit";
  return isMarket ? "takeMarket" : "takeLimit";
}

/** 把价格轴菜单动作收敛为平台无关的快捷订单意图。 */
export function createQuickOrderTicket(
  selection: QuickOrderSelection,
  action: QuickOrderAction,
): QuickOrderTicket | null {
  if (selection.status === "invalid") return null;
  if (action !== "create" && selection.status !== "ready") return null;

  const readySelection = selection.status === "ready" ? selection : null;
  return {
    mode: action === "takeMarket" ? "triggerMarket" : action === "limit" ? "limit" : "triggerLimit",
    side:
      action === "create"
        ? (readySelection?.breakoutSide ?? QUICK_ORDER_FALLBACK_SIDE)
        : (readySelection?.side ?? QUICK_ORDER_FALLBACK_SIDE),
    amount: "",
    price: action === "takeMarket" ? "" : selection.price,
    triggerPrice: action === "takeMarket" ? selection.price : "",
  };
}

/** 把快捷订单意图解析为 OrderDraft 使用的实际 tab。 */
export function resolveQuickOrderTicketTab(
  ticket: QuickOrderTicket,
  markPrice: string | undefined,
): Extract<OrderTypeTab, "limit" | "stopLimit" | "stopMarket" | "takeLimit" | "takeMarket"> | null {
  if (ticket.mode === "limit") return "limit";
  return resolveQuickTriggerTab(
    ticket.side,
    ticket.mode === "triggerMarket",
    ticket.triggerPrice,
    markPrice,
  );
}

interface CreateQuickOrderDraftInput {
  readonly side: OrderSide;
  readonly tab: Extract<
    OrderTypeTab,
    "limit" | "market" | "stopLimit" | "stopMarket" | "takeLimit" | "takeMarket"
  >;
  readonly sizeInput: string;
  readonly price: string;
  readonly triggerPrice: string;
}

/** 构造与主 OrderDraft 完全独立的快捷草稿，仅开放 base-size/GTC/非 Reduce Only。 */
export function createQuickOrderDraft(input: CreateQuickOrderDraftInput): OrderDraft {
  return {
    side: input.side,
    tab: input.tab,
    orderBasis: "size",
    sizeInput: input.sizeInput,
    valueInput: "",
    marginInput: "",
    price: input.price,
    triggerPrice: input.triggerPrice,
    tif: "Gtc",
    reduceOnly: false,
    tpsl: {
      enabled: false,
      tpTriggerPrice: "",
      slTriggerPrice: "",
      tpGain: "",
      slLoss: "",
      amountUnit: "%",
      tpInputSource: "trigger",
      slInputSource: "trigger",
    },
    twapRunningDays: "",
    twapRunningHours: "",
    twapRunningMinutes: "30",
    twapRandomize: false,
    twapAdvancedEnabled: false,
    twapTriggerPrice: "",
    twapMaxPrice: "",
    twapMinPrice: "",
    scaleStartPrice: "",
    scaleEndPrice: "",
    scaleTotalOrders: "",
    scaleSizeSkew: "1",
    trailingRetracement: "",
    trailingRetracementUnit: "percent",
    trailingActivationEnabled: false,
    trailingActivationPrice: "",
  };
}

export interface ResolveQuickOrderVerdictInput extends CreateQuickOrderDraftInput {
  readonly isTradingModeAuthoritative: boolean;
  readonly market: PerpMarket;
  readonly leverage: number;
  readonly marginMode: MarginMode;
  readonly maxSlippageBps: number;
  readonly account?: AccountSummary;
  readonly mid?: string;
  readonly mark?: string;
  /** HL `userFees` 原始费率（不含 builder fee）；确认页费率档与预估费用由内核按本单类型定稿。 */
  readonly feeRates?: OrderConfirmationFeeRates;
}

export type QuickOrderVerdict =
  | {
      readonly canSubmit: true;
      readonly vars: PlaceOrderVars;
      /** 确认页 view model（与主下单面同一份 `summarizeOrderConfirmation`）。 */
      readonly confirmation: OrderConfirmation;
    }
  | {
      readonly canSubmit: false;
      readonly reason: OrderDraftBlocker;
    };

/** 快捷下单的深裁决口：壳不取得主下单 assessment 零件。 */
export function resolveQuickOrderVerdict(input: ResolveQuickOrderVerdictInput): QuickOrderVerdict {
  const assessment = assessOrderDraft(createQuickOrderDraft(input), {
    market: input.market,
    leverage: input.leverage,
    marginMode: input.marginMode,
    canUseTradingMode: input.isTradingModeAuthoritative,
    maxSlippageBps: input.maxSlippageBps,
    ...(input.account ? { account: input.account } : {}),
    ...(input.mid !== undefined ? { mid: input.mid } : {}),
    ...(input.mark !== undefined ? { mark: input.mark } : {}),
  });
  const vars = assessment.vars;
  if (assessment.canSubmit && vars !== null && vars.kind !== "chase") {
    return {
      canSubmit: true,
      vars,
      confirmation: summarizeOrderConfirmation({
        request: vars,
        referencePrice: input.mark ?? input.mid,
        feeRates:
          input.feeRates === undefined ? undefined : orderFeeRates(input.feeRates, vars.kind),
      }),
    };
  }
  const reason = assessment.issues[0]?.code;
  if (reason === undefined) throw new Error("Quick order must have a blocker when not submittable");
  return { canSubmit: false, reason };
}
