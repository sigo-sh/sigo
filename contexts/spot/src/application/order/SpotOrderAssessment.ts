import BigNumber from "bignumber.js";

import { floorHlSizeToLot, isValidHlSizeLot, safeBN } from "@sigla/shared-kernel";
import {
  computeTwapSchedule,
  effectiveMarketSlippageRate,
  postOnlyCrossedSide,
  resolveTwapAdvanced,
  TWAP_MIN_NOTIONAL,
  type PostOnlyBbo,
  type RaisedIssue,
  type TwapAdvancedTrigger,
  type TwapSchedule,
} from "@sigla/trading-kernel";

import type { createSpotOrderCalculations } from "../../domain/calculators/createSpotOrderCalculations";
import {
  computeSpotScaleLadder,
  type SpotScaleLadder,
} from "../../domain/calculators/spotScaleLadder";
import type { SpotMarket } from "../../domain/entities/SpotMarket";

export type SpotOrderTypeTab = "limit" | "market" | "chase" | "scale" | "twap";

export interface SpotOrderDraft {
  side: "buy" | "sell";
  orderType: SpotOrderTypeTab;
  /** size=base coin 数量输入；value=USDC 金额输入 */
  orderBasis: "size" | "value";
  sizeInput: string;
  /** USDC 金额输入（orderBasis==="value" 时使用） */
  valueInput: string;
  price: string;
  /** 普通 Limit 的 TIF 偏好；Chase 不读取此字段。 */
  tif: "Gtc" | "Ioc" | "Alo";
  /** Scale 的独立 TIF 偏好，避免切换类型时污染普通 Limit。 */
  scaleTif: "Gtc" | "Ioc" | "Alo";
  scaleStartPrice: string;
  scaleEndPrice: string;
  scaleTotalOrders: string;
  scaleSizeSkew: string;
  /** TWAP 运行时长「天」格（仅 orderType=twap；串型，NaN-prone）。三格口径归 kernel TWAP Running Time。 */
  twapRunningDays: string;
  /** TWAP 运行时长「小时」格。 */
  twapRunningHours: string;
  /** TWAP 运行时长「分钟」格。 */
  twapRunningMinutes: string;
  /** TWAP 子单时间随机化 → HL `twapOrder` 的 `t`。 */
  twapRandomize: boolean;
  /** TWAP Advanced 勾选态；关闭时 trigger / Max / Min 全部不参与评估与提交。 */
  twapAdvancedEnabled: boolean;
  /** TWAP Advanced 触发价 → `details.t.p`（串型，NaN-prone）。 */
  twapTriggerPrice: string;
  /** TWAP Advanced 买入上限价（仅 Buy 读）→ `details.s`。 */
  twapMaxPrice: string;
  /** TWAP Advanced 卖出下限价（仅 Sell 读）→ `details.s`。 */
  twapMinPrice: string;
}

export interface AssessSpotOrderContext {
  readonly calculations?: ReturnType<typeof createSpotOrderCalculations>;
  market: SpotMarket;
  availableBase: BigNumber;
  availableQuote: BigNumber;
  mid?: string;
  /**
   * 该盘 spot asset ctx 的 `markPx`。**只**做 Buy 的 % 反填分母（Market / TWAP，对齐官方，SIGLA-1139）；
   * 参考价 / Order Value / 滑点估算仍按 `mid`。缺席时 Market / TWAP 的 % 反填为空，不回退 mid。
   */
  markPx?: string;
  /** 当前最优买卖价；Limit + ALO 穿价判据用，缺失则不拦。 */
  bbo?: PostOnlyBbo;
  /**
   * 下单区市价单的最大滑点（bps）——**用户设置项**，与永续下单区共用同一个值
   * （官方现货下单区同印同一个 Max Slippage）。必填：壳显式喂设置值，杜绝新的硬编码常量；
   * 默认值住 `@sigla/trading-kernel` 的 `DEFAULT_MAX_SLIPPAGE_BPS`。
   */
  maxSlippageBps: number;
}

/** basis 保量切换所需的最小上下文；余额与提交滑点不参与单位换算。 */
export interface SpotOrderBasisTransitionContext {
  readonly calculations?: ReturnType<typeof createSpotOrderCalculations>;
  readonly market: SpotMarket;
  readonly mid?: string;
  /**
   * 该盘 spot asset ctx 的 `markPx`。**只**做 Buy 的 % 反填分母（Market / TWAP，对齐官方，SIGLA-1139）；
   * 参考价 / Order Value / 滑点估算仍按 `mid`。缺席时 Market / TWAP 的 % 反填为空，不回退 mid。
   */
  readonly markPx?: string;
}

/** 现货下单票不可提交的原因词汇（优先级 context 私有，壳只把它译成文案）。 */
export type SpotOrderBlocker =
  | "missingSize"
  | "invalidSizeLot"
  | "missingPrice"
  | "invalidPrice"
  | "postOnlyCrossesAsk"
  | "postOnlyCrossesBid"
  | "missingMid"
  | "insufficientBalance"
  | "belowMinNotional"
  | "belowTwapMinNotional"
  | "invalidScaleRange"
  | "invalidScaleOrders"
  | "invalidScaleSizeSkew"
  | "belowScaleMinNotional"
  | "missingTwapDuration"
  | "invalidTwapDuration"
  | "invalidTwapTrigger"
  | "invalidTwapPriceBound";

/** 现货下单票可聚焦的输入格（Scale 起止价各自独立）；表单级问题落 `"form"`。 */
export type SpotOrderIssueField =
  | "price"
  | "scaleStartPrice"
  | "scaleEndPrice"
  | "scaleOrders"
  | "scaleSizeSkew"
  | "chaseDistance"
  | "size"
  | "twapDuration"
  | "twapTriggerPrice"
  | "twapMaxPrice"
  | "twapMinPrice";

export type SpotRaisedIssue = RaisedIssue<SpotOrderBlocker, SpotOrderIssueField>;

/**
 * HL 订单最小名义价值 = $10 USDC（size × 提交价）。
 * doc: hyperliquid-docs/for-developers/api/exchange-endpoint「Order must have minimum value of $10」。
 * ⚠️ 待 spike：HL 可能对「卖出某 token 全部余额」豁免此下限（清 dust），文档未写明，暂保守一律拦。
 */
export const SPOT_MIN_ORDER_VALUE_USDC = 10;

export interface SpotLimitOrderVars {
  kind: "limit";
  market: SpotMarket;
  side: "buy" | "sell";
  size: string;
  price: string;
  tif: "Gtc" | "Ioc" | "Alo";
}

export interface SpotMarketOrderVars {
  kind: "market";
  market: SpotMarket;
  side: "buy" | "sell";
  size: string;
  mid: string;
  slippageBps: number;
}

export interface SpotScaleOrderVars {
  readonly kind: "scale";
  readonly market: SpotMarket;
  readonly side: "buy" | "sell";
  readonly size: string;
  /** 逐腿 floor-to-lot 后真实提交量合计，供确认页如实展示。 */
  readonly totalChildSize: string;
  readonly startPrice: string;
  readonly endPrice: string;
  readonly totalOrders: string;
  readonly sizeSkew: string;
  readonly tif: "Gtc" | "Ioc" | "Alo";
}

/**
 * 现货 TWAP 下单参数 → HL `twapOrder` action。
 * 无 cloid（生命周期由权威 `twapId` 表示）、无 builder（HL `twapOrder` 协议层无 builder 字段）、
 * 无 reduce-only（现货无仓位语义，`r` 恒 false）。
 */
export interface SpotTwapOrderVars {
  readonly kind: "twap";
  readonly market: SpotMarket;
  readonly side: "buy" | "sell";
  /** TWAP 总量（已按 szDecimals 截 lot 的 base 数量）→ HL `s`。 */
  readonly size: string;
  /** 运行时长（分钟，assessment 守 [5,1440]；写路径不夹取，HL 受理到 10080）→ HL `m`。 */
  readonly minutes: number;
  /** 子单时间随机化 → HL `t`。 */
  readonly randomize: boolean;
  /** Advanced 触发条件 → `details.t`（参考价 = mid）。 */
  readonly trigger?: TwapAdvancedTrigger;
  /** Advanced 价格边界（Buy=Max / Sell=Min）→ `details.s`。 */
  readonly priceBound?: string;
}

export type SpotPlaceOrderVars =
  SpotLimitOrderVars | SpotMarketOrderVars | SpotScaleOrderVars | SpotTwapOrderVars;

export interface SpotOrderAssessment {
  canSubmit: boolean;
  blockers: SpotOrderBlocker[];
  /** 按优先级排好的问题；`field` 只在同一 code 需落到更细的可聚焦字段时覆写元数据。 */
  issues: ReadonlyArray<SpotRaisedIssue>;
  vars: SpotPlaceOrderVars | null;
  /** 折算后实际下单的 base size（lot 截断后），供 UI 在「按金额/ratio」输入时显示「≈ N 币」；无有效 size → null。 */
  effectiveSize: string | null;
  /** 订单名义价值（实际 lot size × 提交价）；数量或价格无效时为 null。 */
  orderValue: BigNumber | null;
  /** Scale 的真实逐单预览；非 Scale 或结构未完成时为 null。 */
  scaleLadder: SpotScaleLadder | null;
  /** TWAP 子单调度摘要（频率/子单数/每子单量）；非 TWAP 时为 null。 */
  twapSchedule: TwapSchedule | null;
}

/**
 * 市价单实际提交的 IOC 限价 = mid 经滑点调整（buy 上调 / sell 下调）后套 HL 价格格式。
 * 规整走「协议量化」门（side 必填，ADR-0134 决策 1）。
 * 提交（SpotOrderForm）与 $10 名义价值预校验共用，保证前端判断口径 == 上链订单。
 */
export function resolveSpotMarketPrice(
  market: SpotMarket,
  mid: string,
  side: "buy" | "sell",
  slippageBps: number,
): string {
  const slip = effectiveMarketSlippageRate(side, slippageBps);
  const factor = side === "buy" ? new BigNumber(1).plus(slip) : new BigNumber(1).minus(slip);
  return market.roundToValidTick(safeBN(mid).multipliedBy(factor), side);
}

export function resolveSpotOrderSize(
  draft: SpotOrderDraft,
  ctx: SpotOrderBasisTransitionContext,
): string {
  const { market } = ctx;

  // 按金额折算必然带除法余数，须截到 szDecimals lot——
  // 否则拿未对齐的 size 去跑 isValidHlSizeLot 几乎必判 invalidSizeLot（金额输入本身无 lot 约束）。
  // 与提交时 market.formatSize 的截断规则一致。
  if (draft.orderBasis === "value" && draft.valueInput !== "") {
    const scaleLadder =
      draft.orderType === "scale"
        ? (ctx.calculations?.scale ?? computeSpotScaleLadder)(
            {
              side: draft.side,
              startPrice: draft.scaleStartPrice,
              endPrice: draft.scaleEndPrice,
              totalOrders: draft.scaleTotalOrders,
              sizeSkew: draft.scaleSizeSkew,
              totalSize: "1",
            },
            market,
          )
        : null;
    const price =
      scaleLadder?.valid === true
        ? scaleLadder.averagePrice
        : safeBN(draft.orderType === "limit" ? draft.price : (ctx.mid ?? ""));
    if (price.lte(0) || price.isNaN()) return "";
    const size = safeBN(draft.valueInput).dividedBy(price);
    return size.isNaN() ? "" : floorHlSizeToLot(size, market.szDecimals).toString();
  }

  return draft.sizeInput;
}

/**
 * 百分比滑块的折算参考价：Scale 取阶梯均价；Limit 取已填的有效限价、未填时回落 mid
 * （否则未填价时「买入按数量 / 卖出按金额」写回为空、滑块拖不动）；Buy 的 Market / TWAP 取 markPx，其余取 mid。
 * 只服务滑块的写回与派生，不参与提交价。
 */
function spotReferencePrice(
  draft: SpotOrderDraft,
  ctx: SpotOrderBasisTransitionContext,
): BigNumber {
  if (draft.orderType === "scale") {
    const ladder = (ctx.calculations?.scale ?? computeSpotScaleLadder)(
      {
        side: draft.side,
        startPrice: draft.scaleStartPrice,
        endPrice: draft.scaleEndPrice,
        totalOrders: draft.scaleTotalOrders,
        sizeSkew: draft.scaleSizeSkew,
        totalSize: "1",
      },
      ctx.market,
    );
    return ladder.valid ? ladder.averagePrice : new BigNumber(0);
  }
  if (draft.orderType === "limit") {
    const limitPrice = safeBN(draft.price);
    if (limitPrice.isFinite() && limitPrice.gt(0)) return limitPrice;
  }
  // 官方实测（SIGLA-1139）：Buy 的 Market / TWAP % 反填按 markPx；Sell / Scale 不涉及或维持 mid。
  if (draft.side === "buy" && (draft.orderType === "market" || draft.orderType === "twap")) {
    return safeBN(ctx.markPx ?? "");
  }
  return safeBN(ctx.mid ?? "");
}

/** TWAP 时长三格全空 = 没填（与「填了但越界」分开报）。 */
export function isTwapDurationEmpty(
  draft: Pick<SpotOrderDraft, "twapRunningDays" | "twapRunningHours" | "twapRunningMinutes">,
): boolean {
  return (
    draft.twapRunningDays === "" && draft.twapRunningHours === "" && draft.twapRunningMinutes === ""
  );
}

/** Scale 区间非法时落在哪一端：起始价本身合法 ⇒ 结束价那格。 */
function raiseIssue(
  code: SpotOrderBlocker,
  draft: SpotOrderDraft,
  market: SpotMarket,
): SpotRaisedIssue {
  if (code === "invalidTwapPriceBound") {
    return { code, field: draft.side === "sell" ? "twapMinPrice" : "twapMaxPrice" };
  }
  if (code === "invalidTwapTrigger") return { code, field: "twapTriggerPrice" };
  if (code !== "invalidScaleRange") return { code };
  const startValid =
    safeBN(draft.scaleStartPrice).gt(0) && market.isValidPriceTick(draft.scaleStartPrice);
  return { code, field: startValid ? "scaleEndPrice" : "scaleStartPrice" };
}

function assessmentResult(
  draft: SpotOrderDraft,
  market: SpotMarket,
  blockers: ReadonlyArray<SpotOrderBlocker>,
  values: Pick<SpotOrderAssessment, "vars" | "effectiveSize" | "orderValue"> & {
    readonly scaleLadder?: SpotScaleLadder | null;
    readonly twapSchedule?: TwapSchedule | null;
  },
): SpotOrderAssessment {
  return {
    canSubmit: blockers.length === 0 && values.vars !== null,
    blockers: [...blockers],
    issues: blockers.map((code) => raiseIssue(code, draft, market)),
    ...values,
    scaleLadder: values.scaleLadder ?? null,
    twapSchedule: values.twapSchedule ?? null,
  };
}

/** 当前 spot 输入量相对买入预算/可卖量的派生百分比（整数百分比，与 perps `resolveOrderSizeRatio` 同口径）。 */
export function resolveSpotOrderSizeRatio(
  draft: SpotOrderDraft,
  ctx: AssessSpotOrderContext,
): number {
  const denominator = draft.side === "sell" ? ctx.availableBase : ctx.availableQuote;
  if (!denominator.isFinite() || denominator.lte(0)) return 0;
  const numerator = spotSizeRatioNumerator(draft, ctx);
  if (!numerator.isFinite() || numerator.lte(0)) return 0;
  const ratio = BigNumber.max(0, BigNumber.min(100, numerator.div(denominator).times(100)));
  // eslint-disable-next-line quote-format-gate/no-bare-rounding-mode -- 滑块档位是无量纲百分比整数（返回 number 非展示串），不属 quote 金额门，口径与 perps resolveOrderSizeRatio 一致
  return ratio.integerValue(BigNumber.ROUND_HALF_UP).toNumber();
}

/**
 * 与 `spotOrderDraftPatchForSizeRatio` 严格互逆，四种组合同用一个参考价：
 * 买入按金额 = 金额本身；买入按数量 = 数量 × 参考价；卖出按数量 = 数量；卖出按金额 = 金额 ÷ 参考价。
 * 不经提交口径的 lot 截断——否则 limit 未填价时写回了值、派生却归 0，滑块回弹。
 */
function spotSizeRatioNumerator(
  draft: SpotOrderDraft,
  ctx: SpotOrderBasisTransitionContext,
): BigNumber {
  const input = safeBN(draft.orderBasis === "value" ? draft.valueInput : draft.sizeInput);
  const sameUnitAsBudget = (draft.side === "buy") === (draft.orderBasis === "value");
  if (sameUnitAsBudget) return input;
  const price = spotReferencePrice(draft, ctx);
  if (!price.isFinite() || price.lte(0)) return new BigNumber(0);
  return draft.side === "buy" ? input.times(price) : input.div(price);
}

/** spot 百分比滑块写回当前 basis；买入用 quote 预算，卖出用可卖 base 量。 */
export function spotOrderDraftPatchForSizeRatio(
  draft: SpotOrderDraft,
  ctx: AssessSpotOrderContext,
  ratio: number,
): Partial<SpotOrderDraft> {
  const bounded = BigNumber.max(0, BigNumber.min(100, safeBN(ratio))).div(100);
  if (draft.side === "buy") {
    if (!ctx.availableQuote.isFinite() || ctx.availableQuote.lte(0)) {
      return draft.orderBasis === "value" ? { valueInput: "" } : { sizeInput: "" };
    }
    const value = ctx.availableQuote.times(bounded);
    if (draft.orderBasis === "value") return { valueInput: value.isZero() ? "" : value.toFixed() };
    const price = spotReferencePrice(draft, ctx);
    if (!price.isFinite() || price.lte(0)) return { sizeInput: "" };
    const size = floorHlSizeToLot(value.div(price), ctx.market.szDecimals);
    return { sizeInput: size.isZero() ? "" : size.toFixed() };
  }
  if (!ctx.availableBase.isFinite() || ctx.availableBase.lte(0)) {
    return draft.orderBasis === "size" ? { sizeInput: "" } : { valueInput: "" };
  }
  const size = floorHlSizeToLot(ctx.availableBase.times(bounded), ctx.market.szDecimals);
  if (draft.orderBasis === "size") return { sizeInput: size.isZero() ? "" : size.toFixed() };
  const price = spotReferencePrice(draft, ctx);
  const value = size.times(price);
  return { valueInput: value.isFinite() && value.gt(0) ? value.toFixed() : "" };
}

export interface SpotBookLevelFillIntent {
  readonly level: { readonly px: string; readonly total: string; readonly totalQuote: string };
  readonly side: "bid" | "ask";
  readonly column: "price" | "size" | "total";
  readonly unit: "base" | "quote";
}
export interface SpotBookLevelFillContext {
  readonly market: SpotMarket;
  readonly availableBase: BigNumber;
  readonly availableQuote: BigNumber;
}

/**
 * 数量出口：>0 才经 `market.formatSize` 对齐 HL lot（面向提交，0 size 会抛）。
 * floor 后落回 0（或非正 / 非有限）一律回填空串，不抛错——镜像 perps `formatPositiveOrderSize`。
 */
function formatPositiveOrderSize(market: SpotMarket, size: BigNumber): string {
  if (!size.isFinite() || size.lte(0)) return "";
  try {
    return market.formatSize(size);
  } catch {
    return "";
  }
}

/**
 * spot 盘口逐列回填；Max 分母按当前下单 side 取买入预算或可卖量
 * （刻意偏离官方的全量累计回填，ADR-0103 决策 3，SIGLA-1112 裁决维持）。
 * 非法价格（非正）直接返回 `null`（只回价 / 空 patch，不抛错）。
 */
export function spotOrderDraftPatchForBookLevel(
  draft: SpotOrderDraft,
  ctx: SpotBookLevelFillContext,
  intent: SpotBookLevelFillIntent,
): Partial<SpotOrderDraft> | null {
  const orderType = draft.orderType === "market" ? "limit" : draft.orderType;
  const pricePatch = { price: intent.level.px, orderType };
  if (intent.column === "price") return pricePatch;
  const price = safeBN(intent.level.px);
  if (price.lte(0)) return null;
  const total = safeBN(intent.level.total);
  const totalQuote = safeBN(intent.level.totalQuote);
  const maxSize = draft.side === "sell" ? ctx.availableBase : ctx.availableQuote.div(price);
  const cappedSize = BigNumber.min(total, maxSize);
  if (intent.unit === "quote") {
    // 逐档累计 quote，逐字镜像官方 `Math.min(cumNtl, maxTradeSz * px)`（ADR-0103 决策 4）；
    // 不能退化为「累计 base × 被点档位价」——后者在订单簿价格偏离均价时会算错名义价值。
    const cappedQuote = BigNumber.min(totalQuote, maxSize.times(price));
    return {
      ...pricePatch,
      orderBasis: "value",
      valueInput: cappedQuote.gt(0) ? cappedQuote.toFixed() : "",
    };
  }
  return {
    ...pricePatch,
    orderBasis: "size",
    sizeInput: formatPositiveOrderSize(ctx.market, cappedSize),
  };
}

export function assessSpotOrderDraft(
  draft: SpotOrderDraft & { readonly orderType: Exclude<SpotOrderTypeTab, "chase"> },
  ctx: AssessSpotOrderContext,
): SpotOrderAssessment {
  const { market } = ctx;
  const blockers: SpotOrderBlocker[] = [];

  const rawSize = safeBN(resolveSpotOrderSize(draft, ctx));
  const flooredSize = floorHlSizeToLot(rawSize, market.szDecimals);
  const effectiveSize = flooredSize.gt(0) ? flooredSize.toString() : null;

  if (rawSize.isNaN() || rawSize.lte(0)) {
    blockers.push("missingSize");
  } else if (!isValidHlSizeLot(rawSize, market.szDecimals)) {
    blockers.push("invalidSizeLot");
  }

  // 价/mid 齐备性校验（limit 看价；market 看 mid；scale 由 ladder 统一校验区间）。
  const rawPrice = safeBN(draft.price);
  if (draft.orderType === "limit") {
    if (draft.price === "") {
      blockers.push("missingPrice");
    } else if (rawPrice.isNaN() || rawPrice.lte(0) || !market.isValidPriceTick(rawPrice)) {
      blockers.push("invalidPrice");
    } else if (draft.tif === "Alo") {
      // ALO 只能作为 resting order：买价触及 ask / 卖价触及 bid 会立即成交被 HL 取消，提交前就地拦。
      // https://hyperliquid.gitbook.io/hyperliquid-docs/trading/order-types
      const crossed = postOnlyCrossedSide({ side: draft.side, price: rawPrice, bbo: ctx.bbo });
      if (crossed === "ask") blockers.push("postOnlyCrossesAsk");
      if (crossed === "bid") blockers.push("postOnlyCrossesBid");
    }
  } else if ((draft.orderType === "market" || draft.orderType === "twap") && !ctx.mid) {
    // TWAP 按市价逐子单执行——无 mid 就没有名义价值/余额/摘要的参考价。
    blockers.push("missingMid");
  }

  const scaleLadder =
    draft.orderType === "scale"
      ? (ctx.calculations?.scale ?? computeSpotScaleLadder)(
          {
            side: draft.side,
            startPrice: draft.scaleStartPrice,
            endPrice: draft.scaleEndPrice,
            totalOrders: draft.scaleTotalOrders,
            sizeSkew: draft.scaleSizeSkew,
            totalSize: flooredSize.toFixed(),
          },
          market,
        )
      : null;
  // TWAP 调度：总量取 floor-to-lot 后的真实提交量，摘要与提交同源。
  const twapSchedule =
    draft.orderType === "twap"
      ? (ctx.calculations?.schedule ?? computeTwapSchedule)(
          {
            days: draft.twapRunningDays,
            hours: draft.twapRunningHours,
            minutes: draft.twapRunningMinutes,
          },
          { size: flooredSize.toFixed(), price: ctx.mid },
        )
      : null;
  if (twapSchedule !== null && !twapSchedule.valid) {
    blockers.push(isTwapDurationEmpty(draft) ? "missingTwapDuration" : "invalidTwapDuration");
  }
  // Advanced：spot 无 mark，trigger 方向与 dead-on-arrival 都按 mid 判（HL 实际参考价见 FINDINGS）。
  const twapAdvanced =
    draft.orderType === "twap"
      ? resolveTwapAdvanced(
          {
            enabled: draft.twapAdvancedEnabled,
            side: draft.side,
            triggerPrice: draft.twapTriggerPrice,
            maxPrice: draft.twapMaxPrice,
            minPrice: draft.twapMinPrice,
          },
          { ticks: market, referencePrice: ctx.mid },
        )
      : null;
  if (twapAdvanced?.invalidTrigger) blockers.push("invalidTwapTrigger");
  if (twapAdvanced?.invalidPriceBound) blockers.push("invalidTwapPriceBound");

  if (scaleLadder?.invalidFields.includes("range")) blockers.push("invalidScaleRange");
  if (scaleLadder?.invalidFields.includes("orders")) blockers.push("invalidScaleOrders");
  if (scaleLadder?.invalidFields.includes("sizeSkew")) blockers.push("invalidScaleSizeSkew");

  if (blockers.length > 0) {
    return assessmentResult(draft, market, blockers, {
      vars: null,
      effectiveSize,
      orderValue: null,
      twapSchedule,
    });
  }

  if (twapSchedule !== null) {
    // 名义价值取 mid（TWAP 无提交价，官方摘要也按当前中价预估）。
    const notional = flooredSize.multipliedBy(safeBN(ctx.mid));
    if (draft.side === "sell" && flooredSize.gt(ctx.availableBase)) {
      blockers.push("insufficientBalance");
    } else if (draft.side === "buy" && notional.gt(ctx.availableQuote)) {
      blockers.push("insufficientBalance");
    }
    // TWAP 总名义额下限 100 USDC（HL 后端拒 `TWAP order value too small. Min is $100.`），
    // 与 limit / market 的 $10 分开；**不额外加「每子单 ≥ $10」预校验**——
    // SIGLA-141 spike 反混淆官方 bundle 表明：官方对片量不足 $10 的处理是**把展示片量抬到
    //「10 ÷ mid」那一档**（已收进 kernel `computeTwapSchedule`），而不是拦下整单；没有证据显示 HL
    // 会因此拒单，多加一条就是我方独有的假拦截。
    if (notional.lt(TWAP_MIN_NOTIONAL)) blockers.push("belowTwapMinNotional");

    if (blockers.length > 0) {
      return assessmentResult(draft, market, blockers, {
        vars: null,
        effectiveSize,
        orderValue: notional,
        twapSchedule,
      });
    }

    return assessmentResult(draft, market, [], {
      vars: {
        kind: "twap",
        market,
        side: draft.side,
        size: market.formatSize(flooredSize),
        minutes: twapSchedule.totalMinutes,
        randomize: draft.twapRandomize,
        ...(twapAdvanced?.trigger ? { trigger: twapAdvanced.trigger } : {}),
        ...(twapAdvanced?.priceBound ? { priceBound: twapAdvanced.priceBound } : {}),
      },
      effectiveSize,
      orderValue: notional,
      twapSchedule,
    });
  }

  if (scaleLadder !== null) {
    const actualSize = scaleLadder.suborders.reduce(
      (sum, child) => sum.plus(child.size),
      new BigNumber(0),
    );
    const orderValue = scaleLadder.suborders.reduce(
      (sum, child) => sum.plus(child.price.times(child.size)),
      new BigNumber(0),
    );
    if (draft.side === "sell" && actualSize.gt(ctx.availableBase)) {
      blockers.push("insufficientBalance");
    } else if (draft.side === "buy" && orderValue.gt(ctx.availableQuote)) {
      blockers.push("insufficientBalance");
    }
    if (scaleLadder.belowMinNotional) blockers.push("belowScaleMinNotional");
    const scaleEffectiveSize = actualSize.gt(0) ? actualSize.toFixed() : null;
    if (blockers.length > 0) {
      return assessmentResult(draft, market, blockers, {
        vars: null,
        effectiveSize: scaleEffectiveSize,
        orderValue,
        scaleLadder,
      });
    }
    return assessmentResult(draft, market, [], {
      vars: {
        kind: "scale",
        market,
        side: draft.side,
        // Repository 必须以首次派生使用的总量重建同一 ladder；若传 floor 后的 children
        // 合计量，skew 场景会再次截 lot，导致预览与实际提交分叉。
        size: flooredSize.toFixed(),
        totalChildSize: scaleEffectiveSize as string,
        startPrice: draft.scaleStartPrice,
        endPrice: draft.scaleEndPrice,
        totalOrders: draft.scaleTotalOrders,
        sizeSkew: draft.scaleSizeSkew,
        tif: draft.scaleTif,
      },
      effectiveSize: scaleEffectiveSize,
      orderValue,
      scaleLadder,
    });
  }

  // size 合法且价/mid 齐备：算实际提交价 → 余额 + $10 最小名义价值校验（口径与提交一致）
  const execPrice =
    draft.orderType === "limit"
      ? market.roundToValidTick(rawPrice, draft.side)
      : resolveSpotMarketPrice(market, ctx.mid!, draft.side, ctx.maxSlippageBps);
  const notional = flooredSize.multipliedBy(safeBN(execPrice));
  // 展示用订单价值（footer / 确认页 / 预估手续费的基数）：市价单按 mid，对齐官方下单面
  // （testnet 2026-09-28 实测：3 PURR 买卖同印 13.81 = 3 × mid）。保护价只用于上链与下方 $10 校验——
  // 拿它展示会让买单多估、卖单少估整整一个最大滑点（8% 设置下 14.91 / 12.70）。
  const orderValue =
    draft.orderType === "limit" ? notional : flooredSize.multipliedBy(safeBN(ctx.mid));

  // 余额预校验：市价 IOC 超卖 HL 不拒单，而是按余额部分成交（SIGLA-1092 testnet 实测 oid 62052622568：
  // origSz 100、实成 ≈20.98），必须客户端拦。买入 limit 按提交价、market 按 mid 估值（orderValue）——
  // 100% 滑块写回的就是 availableQuote ÷ mid，按保护价比会把满仓买入自己拦掉；滑点差额交 IOC 兜底。
  const buyCost = draft.orderType === "limit" ? notional : orderValue;
  if (draft.side === "sell" && flooredSize.gt(ctx.availableBase)) {
    blockers.push("insufficientBalance");
  } else if (draft.side === "buy" && buyCost.gt(ctx.availableQuote)) {
    blockers.push("insufficientBalance");
  }

  if (notional.lt(SPOT_MIN_ORDER_VALUE_USDC)) {
    blockers.push("belowMinNotional");
  }

  if (blockers.length > 0) {
    return assessmentResult(draft, market, blockers, { vars: null, effectiveSize, orderValue });
  }

  const vars: SpotPlaceOrderVars =
    draft.orderType === "limit"
      ? {
          kind: "limit",
          market,
          side: draft.side,
          size: market.formatSize(rawSize),
          price: execPrice,
          tif: draft.tif,
        }
      : {
          kind: "market",
          market,
          side: draft.side,
          size: market.formatSize(rawSize),
          mid: ctx.mid!,
          slippageBps: ctx.maxSlippageBps,
        };

  return assessmentResult(draft, market, [], { vars, effectiveSize, orderValue });
}
