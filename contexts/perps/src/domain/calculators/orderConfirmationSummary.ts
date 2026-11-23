import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";
import { twapSizePerSuborder, type TwapSchedule } from "@sigla/trading-kernel";

import type { PerpsBbo } from "../entities/OrderBookProjection";
import type { OrderDraftVars, PlaceOrderVars } from "../value-objects/orderIntent";
import type { TrailingRetracement } from "../value-objects/trailingStop";
import { computeScaleLadder, type ScaleLadder, type ScaleSuborder } from "./scaleLadder";

const AGGRESSIVE_LIMIT_PRICE_THRESHOLD = new BigNumber("0.03");

export interface OrderConfirmationFeeRates {
  readonly takerRate: string;
  readonly makerRate: string;
}

/**
 * 随父单一次提交的 TP/SL 子腿确认投影（HL `normalTpsl` grouping 的 children）。
 *
 * 消费方只格式化：触发方向、执行方式与子单数量都在这里裁决完，拿到本投影的确认页无需再从
 * side/kind 反推方向，也不必碰协议保护限价（market 腿的 limitPrice 恒 null）。
 * ⚠️ 现状：只有 mobile 确认页消费它；web `OrderConfirmDialog` 仍在 JSX 里按 side × kind 自行派生
 * 并把执行方式写死 `· Market`。两处今天同值只因 `buildAttachedTpsl` 恒发 `isMarket: true`——
 * 一旦真出现 limit 执行的腿，两壳会分叉。收编 web 到本投影是独立的清理项（SIGLA-497 边界外）。
 * 依据：https://hyperliquid.gitbook.io/hyperliquid-docs/trading/take-profit-and-stop-loss-orders-tp-sl
 * （父单关联的 children 为 fixed size = 父单数量、以 mark price 触发）。
 */
export interface OrderConfirmationAttachedLeg {
  readonly kind: "tp" | "sl";
  readonly execution: "market" | "limit";
  /** true = 触发条件为「mark price ≥ 触发价」；false = 「≤ 触发价」。 */
  readonly triggerAbove: boolean;
  readonly triggerPrice: string;
  /** 用户可见限价；market 腿恒 null——HL 那颗 limitPx 只是协议滑点保护价，不是用户限价。 */
  readonly limitPrice: string | null;
  /** 子单数量（HL fixed size：等于父单数量）。 */
  readonly size: string;
}

/** 确认页费率档：ALO（含 chase 每条追价腿）走 maker，其余走 taker——与预估费用挑费率同一条判据。 */
export type OrderConfirmationFeeTier = "maker" | "taker";

/**
 * 订单类型专属确认行（7 种 `vars.kind` 判别联合）：壳按 `kind` 选行模板，只做格式化，不回读 vars / 草稿。
 * 所有价格都是会被签掉的那个数（已按 side 量化到合法 tick）。
 */
export type OrderConfirmationOrder =
  | { readonly kind: "limit"; readonly price: string }
  | {
      readonly kind: "market";
      /** 预估成交参考价（mark ?? mid）；仅展示，保护价仍由提交层按滑点坍缩。 */
      readonly referencePrice: string;
    }
  | {
      readonly kind: "trigger";
      readonly tpsl: "tp" | "sl";
      readonly isMarket: boolean;
      readonly triggerPrice: string;
      /** true = 触发条件为「mark price ≥ 触发价」（SL 在 buy 侧、TP 在 sell 侧向上触发）。 */
      readonly triggerAbove: boolean;
      /** 触发后挂出的限价：market 类是协议保护价，limit 类是用户限价。 */
      readonly executionPrice: string;
    }
  | {
      readonly kind: "trailingStop";
      readonly retracement: TrailingRetracement;
      /** null = 立即激活。 */
      readonly activationPrice: string | null;
      /** 触发后只有 Market 一种执行方式：预估成交参考价（mark ?? mid）。 */
      readonly referencePrice: string | undefined;
    }
  | {
      readonly kind: "twap";
      readonly minutes: number;
      /** 每子单量估值（客户端按调度估算，真实切片由 HL 决定）；与提交 `m` 同一份调度，非法 / 估不出为 null。 */
      readonly sizePerSuborder: BigNumber | null;
      readonly randomize: boolean;
      readonly trigger: { readonly price: string; readonly above: boolean } | null;
      readonly priceBound: { readonly kind: "max" | "min"; readonly value: string } | null;
    }
  | {
      readonly kind: "scale";
      /** 与最终 bulk 发出的 N 个子单同源；阶梯无效时为 null。 */
      readonly ladder: {
        readonly numberOfOrders: number;
        readonly start: ScaleSuborder;
        readonly end: ScaleSuborder;
      } | null;
      /** Size Skew（空串回落 `"1"`，与提交口径一致）。 */
      readonly sizeSkew: string;
    }
  | {
      readonly kind: "chase";
      /** 启动时一次性折出的边界价；null = 不设上限。 */
      readonly boundaryPrice: string | null;
    };

/**
 * Perps 确认页 view model（ADR-0107 Addendum B4）：覆盖全部 `vars.kind`，费率档 / 总量 / Order Value
 * 回落都在这里定稿，壳只做格式化。
 */
export interface OrderConfirmation {
  readonly side: PlaceOrderVars["side"];
  readonly order: OrderConfirmationOrder;
  /** 母单数量；Scale 为逐腿舍回后的实际总量（草稿总量会被每条腿各自 floor 到 lot）。 */
  readonly size: BigNumber;
  /** 用户可选的挂单 TIF（limit / scale）；market（wire 恒 FrontendMarket）/ trigger / TWAP / chase 为 null。 */
  readonly tif: "Gtc" | "Ioc" | "Alo" | null;
  readonly reduceOnly: boolean;
  /** 订单名义价值；undefined = 不展示（trigger-market 不可展示 / 缺参考价）。chase 取 ticket 名义价值。 */
  readonly orderValue: BigNumber | undefined;
  readonly fee: {
    readonly tier: OrderConfirmationFeeTier;
    /** 该档实际适用费率（含 builder fee）；费率未就绪时 undefined。 */
    readonly rate: string | undefined;
    /** 本单预估费用；chase 成交价不可知 ⇒ 恒 undefined。 */
    readonly estimated: BigNumber | undefined;
  };
  readonly aggressiveLimitPriceSide: "bid" | "ask" | null;
  /** 随单 TP/SL 子腿（TP 在前 SL 在后，与提交顺序同源）；无腿为空数组。 */
  readonly attachedTpsl: ReadonlyArray<OrderConfirmationAttachedLeg>;
}

function isTriggerMarket(request: PlaceOrderVars): boolean {
  return request.kind === "trigger" && request.isMarket;
}

export interface SummarizeOrderConfirmationInput {
  readonly request: OrderDraftVars;
  /** 订单本身没有价格时的实时参考价（market 预估成交价 / TWAP 名义价值，取 mark ?? mid）。 */
  readonly referencePrice?: string | undefined;
  /** chase 的名义价值：ticket footer 的 Order Value（mid × 数量），确认框与 footer 同源。 */
  readonly chaseNotional?: BigNumber | undefined;
  readonly bbo?: PerpsBbo | undefined;
  readonly feeRates?: OrderConfirmationFeeRates | undefined;
  /** TWAP 调度（与提交 `m` 同源）；缺席 ⇒ 每子单量为 null。 */
  readonly twapSchedule?: TwapSchedule | null | undefined;
}

function aggressiveLimitPriceSide(
  request: PlaceOrderVars,
  bbo: PerpsBbo | undefined,
): "bid" | "ask" | null {
  if (request.kind !== "limit" || request.tif === "Alo") return null;

  const limitPrice = safeBN(request.price);
  const opposingPrice = request.side === "buy" ? bbo?.ask : bbo?.bid;
  if (
    !limitPrice.isFinite() ||
    limitPrice.lte(0) ||
    opposingPrice === undefined ||
    !opposingPrice.isFinite() ||
    opposingPrice.lte(0)
  ) {
    return null;
  }

  const thresholdPrice =
    request.side === "buy"
      ? opposingPrice.times(new BigNumber("1").plus(AGGRESSIVE_LIMIT_PRICE_THRESHOLD))
      : opposingPrice.times(new BigNumber("1").minus(AGGRESSIVE_LIMIT_PRICE_THRESHOLD));
  const exceedsThreshold =
    request.side === "buy" ? limitPrice.gt(thresholdPrice) : limitPrice.lt(thresholdPrice);
  return exceedsThreshold ? (request.side === "buy" ? "ask" : "bid") : null;
}

/**
 * 子腿触发方向：父单 buy 的 TP 在上方、SL 在下方，父单 sell 整体翻转。
 * 与 `buildAttachedTpsl` 的合法方向校验同一条规则（那边判「填得对不对」，这边讲「怎么触发」）。
 */
function attachedLegsOf(request: PlaceOrderVars): ReadonlyArray<OrderConfirmationAttachedLeg> {
  if (request.kind !== "limit" && request.kind !== "market") return [];
  return (request.attachedTpsl ?? []).map((leg) => ({
    kind: leg.kind,
    execution: leg.isMarket ? "market" : "limit",
    triggerAbove: request.side === "buy" ? leg.kind === "tp" : leg.kind === "sl",
    triggerPrice: leg.triggerPrice,
    limitPrice: leg.isMarket ? null : leg.limitPrice,
    size: request.size,
  }));
}

function positiveProduct(price: string | undefined, size: string): BigNumber | undefined {
  const priceValue = safeBN(price);
  const sizeValue = safeBN(size);
  if (!priceValue.isFinite() || !sizeValue.isFinite() || priceValue.lte(0) || sizeValue.lte(0)) {
    return undefined;
  }
  return priceValue.times(sizeValue);
}

function orderValueOf(
  request: OrderDraftVars,
  referencePrice: string | undefined,
  scaleLadder: ScaleLadder | undefined,
  chaseNotional: BigNumber | undefined,
): BigNumber | undefined {
  if (request.kind === "chase") return chaseNotional;
  if (request.kind === "scale") {
    return scaleLadder?.valid ? scaleLadder.totalNotional : undefined;
  }
  if (isTriggerMarket(request)) return undefined;

  const price =
    request.kind === "limit"
      ? request.price
      : request.kind === "market"
        ? request.mid
        : request.kind === "trigger"
          ? request.limitPrice
          : referencePrice;
  return positiveProduct(price, request.size);
}

/** 独立触发单的触发方向：SL 在 buy 侧向上触发、TP 在 sell 侧向上触发（与随单子腿同一条规则）。 */
function triggerAbove(request: Extract<PlaceOrderVars, { kind: "trigger" }>): boolean {
  return request.tpsl === "sl" ? request.side === "buy" : request.side === "sell";
}

function confirmationOrderOf(
  request: OrderDraftVars,
  referencePrice: string | undefined,
  scaleLadder: ScaleLadder | undefined,
  twapSchedule: TwapSchedule | null | undefined,
): OrderConfirmationOrder {
  switch (request.kind) {
    case "limit":
      return { kind: "limit", price: request.price };
    case "market":
      return { kind: "market", referencePrice: referencePrice ?? request.mid };
    case "trigger":
      return {
        kind: "trigger",
        tpsl: request.tpsl,
        isMarket: request.isMarket,
        triggerPrice: request.triggerPrice,
        triggerAbove: triggerAbove(request),
        executionPrice: request.limitPrice,
      };
    case "trailingStop":
      return {
        kind: "trailingStop",
        retracement: request.retracement,
        activationPrice: request.activationPrice,
        referencePrice,
      };
    case "twap":
      return {
        kind: "twap",
        minutes: request.minutes,
        sizePerSuborder: twapSizePerSuborder(twapSchedule),
        randomize: request.randomize,
        trigger: request.trigger ?? null,
        priceBound: request.priceBound
          ? { kind: request.side === "buy" ? "max" : "min", value: request.priceBound }
          : null,
      };
    case "scale": {
      const start = scaleLadder?.suborders[0];
      const end = scaleLadder?.suborders[scaleLadder.suborders.length - 1];
      return {
        kind: "scale",
        ladder:
          scaleLadder?.valid && start && end
            ? { numberOfOrders: scaleLadder.numberOfOrders, start, end }
            : null,
        sizeSkew: request.sizeSkew === "" ? "1" : request.sizeSkew,
      };
    }
    case "chase":
      return { kind: "chase", boundaryPrice: request.boundaryPrice };
  }
}

// 只有用户可选的挂单 TIF（limit / scale）才出；市价单 wire 是 FrontendMarket（SIGLA-1029），
// 已由订单类型 Tag「Market」表达，trigger / TWAP / chase 无母单 TIF。
function tifOf(request: OrderDraftVars): OrderConfirmation["tif"] {
  return request.kind === "limit" || request.kind === "scale" ? request.tif : null;
}

/** OrderDraftVars → 确认页 view model；所有金额派生全程 BigNumber。 */
export function summarizeOrderConfirmation(
  {
    request,
    referencePrice,
    chaseNotional,
    bbo,
    feeRates,
    twapSchedule,
  }: SummarizeOrderConfirmationInput,
  calculateScaleLadder = computeScaleLadder,
): OrderConfirmation {
  const scaleLadder =
    request.kind === "scale"
      ? calculateScaleLadder(
          {
            side: request.side,
            startPrice: request.startPrice,
            endPrice: request.endPrice,
            totalOrders: request.totalOrders,
            sizeSkew: request.sizeSkew,
            totalSize: request.size,
          },
          request.market,
        )
      : undefined;
  const tif = tifOf(request);
  const tier: OrderConfirmationFeeTier =
    request.kind === "chase" || tif === "Alo" ? "maker" : "taker";
  const rate = feeRates ? (tier === "maker" ? feeRates.makerRate : feeRates.takerRate) : undefined;
  const parsedRate = safeBN(rate);
  const orderValue = orderValueOf(request, referencePrice, scaleLadder, chaseNotional);
  // chase 由 Sigla 客户端循环追价，成交价不可知 ⇒ 不给预估费用（缺席即 `--`）。
  const estimated =
    request.kind !== "chase" &&
    orderValue &&
    rate !== undefined &&
    parsedRate.isFinite() &&
    parsedRate.gte(0)
      ? orderValue.times(parsedRate)
      : undefined;
  const size =
    scaleLadder?.valid && scaleLadder.suborders.length > 0
      ? scaleLadder.suborders.reduce(
          (total, suborder) => total.plus(suborder.size),
          new BigNumber(0),
        )
      : safeBN(request.size);

  return {
    side: request.side,
    order: confirmationOrderOf(request, referencePrice, scaleLadder, twapSchedule),
    size,
    tif,
    reduceOnly: request.reduceOnly ?? false,
    orderValue,
    fee: { tier, rate, estimated },
    aggressiveLimitPriceSide:
      request.kind === "chase" ? null : aggressiveLimitPriceSide(request, bbo),
    attachedTpsl: request.kind === "chase" ? [] : attachedLegsOf(request),
  };
}
