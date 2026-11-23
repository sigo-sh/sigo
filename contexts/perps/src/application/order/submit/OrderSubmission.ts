/**
 * OrderSubmission —— 下单数量解析与平仓数量（application 层，React-free）。
 *
 * - `resolveOrderSize`：basis（size / value / margin）→ base 数量的唯一实现，下单票裁决、footer 与
 *   TP/SL «$» 换算共用；`resolveOrderSizeRatio` / `orderDraftPatchFor*` 是滑杆与盘口回填的 patch。
 * - `resolveCloseSize`：平仓计划的 percentage / selected size → size 唯一实现（弹窗展示与
 *   Limit / Chase / Market 提交共用，杜绝公式分叉）。
 *
 * 下单票逐侧裁决在 `../ticket/assessOrderDraft`（ADR-0107 Addendum B5）。
 * 金融数值全程 BigNumber；size/price 出口经 `PerpMarket.format*`。
 */
import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";

import { needsLimitPrice } from "../../../domain/calculators/orderDraftSelectors";
import {
  resolveScaleReferencePrice,
  resolveScaleTotalSizeFromValue,
} from "../../../domain/calculators/scaleLadder";
import type { AccountSummary } from "../../../domain/entities/AccountSummary";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { MarginMode, Position } from "../../../domain/entities/Position";
import type { TradeCapacity } from "../../../domain/entities/TradeCapacity";
import type { OrderDraft } from "../../../domain/value-objects/orderDraftTypes";
import { resolveMaxOrderSize } from "../ticket/maxOrderSize";

/** basis 保量切换所需的最小上下文；盘口 adapter 无需为此拉入容量/保证金模式。 */
export interface OrderBasisTransitionContext {
  readonly market: PerpMarket;
  readonly leverage?: number;
  readonly mid?: string;
  readonly mark?: string;
}

/** size 解析（basis→size）所需上下文——不含提交口径（滑点等）。 */
export interface OrderSizeContext extends OrderBasisTransitionContext {
  readonly leverage: number;
  /** 已连接时须等 HL 权威mode；未连接保留既有只读换算。 */
  readonly canUseTradingMode: boolean;
  readonly marginMode: MarginMode;
  readonly account?: AccountSummary;
  /**
   * 逐方向额度（HL `activeAssetData`）：滑杆分母 = 该方向的 `maxTradeSzs`（SIGLA-70）。
   * 缺省（未连钱包 / 首帧未到）时滑杆解析为 0——镜像官方 `?? 0`，不拿账户级标量顶替。
   */
  readonly capacity?: TradeCapacity;
  /**
   * HIP-3 市场的持仓（SIGLA-1310）：`account` 恒为主 DEX 摘要，查不到 HIP-3 仓位；
   * `market.isMainDex` 为 false 时改从这里取。主 DEX 市场忽略此字段，继续走 `account`。
   */
  readonly dexPosition?: Position;
  /**
   * 持仓读侧非 fresh（SIG-183）：持仓是「未知」不是「无」。reduce-only 可减量按 0 保守处理，
   * 不读 `account` / `dexPosition` 里可能陈旧的仓位。
   */
  readonly positionUnknown?: boolean;
  /** Scale 参考价计算器（运行时注入带缓存的版本，纯盘口更新不重复校验阶梯 tick）。 */
  readonly calculateScaleReference?: typeof resolveScaleReferencePrice;
}

/** 平仓数量命令：percentage 与 selected size 互斥，禁止两份金融真值同时进入提交层。 */
export type CloseAmount =
  { readonly pct: number; readonly size?: never } | { readonly size: string; readonly pct?: never };

/**
 * Max 的被动侧换算参考价：限价类取用户限价，Scale 取阶梯 Size Skew 加权均价
 * （阶梯非法为 null），其余恒 null（按服务端 mark 口径）。Max / `%` 反填 / 超量门同源。
 */
export function draftMaxReferencePrice(
  draft: OrderDraft,
  market: PerpMarket,
  calculateScaleReference: typeof resolveScaleReferencePrice = resolveScaleReferencePrice,
): string | null {
  if (needsLimitPrice(draft.tab)) return draft.price;
  if (draft.tab !== "scale") return null;
  return (
    calculateScaleReference(
      {
        side: draft.side,
        startPrice: draft.scaleStartPrice,
        endPrice: draft.scaleEndPrice,
        totalOrders: draft.scaleTotalOrders,
        sizeSkew: draft.scaleSizeSkew,
      },
      market,
    )?.toFixed() ?? null
  );
}

/**
 * 该方向最大可下量（base coin）——普通单取服务端逐方向额度、reduce-only 取可减量。
 * 限价类 / Scale 把参考价交给被动侧换算（见 `draftMaxReferencePrice`）；市价类恒按服务端 mark 口径。
 */
export function draftMaxOrderSize(
  draft: OrderDraft,
  ctx: Pick<
    OrderSizeContext,
    | "market"
    | "account"
    | "capacity"
    | "dexPosition"
    | "positionUnknown"
    | "calculateScaleReference"
  >,
): BigNumber {
  // 该 coin 的现有持仓 = reduce-only 可减量的来源；账户未到 / 无仓时 undefined。
  // HIP-3 市场主 DEX 摘要查不到仓位，改走 ctx.dexPosition（SIGLA-1310）。
  const position = ctx.positionUnknown
    ? undefined
    : ctx.market.isMainDex
      ? ctx.account?.findPosition(ctx.market.coin)
      : ctx.dexPosition;
  return resolveMaxOrderSize({
    side: draft.side,
    reduceOnly: draft.reduceOnly,
    limitPrice: draftMaxReferencePrice(draft, ctx.market, ctx.calculateScaleReference),
    ...(ctx.capacity ? { capacity: ctx.capacity } : {}),
    ...(position ? { position } : {}),
  });
}

/** 草稿是否填了当前 basis 的数量输入。 */
export function hasOrderSizeInput(draft: OrderDraft): boolean {
  return (
    (draft.orderBasis === "size" && draft.sizeInput !== "") ||
    (draft.orderBasis === "value" && draft.valueInput !== "") ||
    (draft.orderBasis === "margin" && draft.marginInput !== "")
  );
}

/**
 * 坍缩出 base coin 数量（纯 BigNumber，未格式化）。
 * 按 orderBasis：size 直取 / value=名义÷价 / margin=保证金×杠杆÷价。
 * 限价类取 draft.price，市价类取 mark/mid；价格缺失 / ≤0 时返回 0。
 */
function orderSizeReferencePrice(draft: OrderDraft, ctx: OrderBasisTransitionContext): BigNumber {
  // Scale 的 value / margin ↔ size 往返与 computeSizeBN 同源（阶梯加权均价），否则 `%` 回写会漂移；
  // 阶梯非法时退回 mark。
  if (draft.tab === "scale") {
    const scaleRef = draftMaxReferencePrice(draft, ctx.market);
    if (scaleRef !== null) return safeBN(scaleRef);
  }
  return safeBN(needsLimitPrice(draft.tab) ? draft.price : (ctx.mark ?? ctx.mid ?? ""));
}

function computeSizeBN(draft: OrderDraft, ctx: OrderSizeContext): BigNumber {
  if (draft.orderBasis === "margin" && !ctx.canUseTradingMode) return new BigNumber(0);
  if (draft.tab === "scale" && draft.orderBasis !== "size") {
    const leverage = safeBN(ctx.leverage ?? 0);
    if (draft.orderBasis === "margin" && (!leverage.isFinite() || leverage.lte(0))) {
      return new BigNumber(0);
    }
    const totalValue =
      draft.orderBasis === "value"
        ? draft.valueInput
        : safeBN(draft.marginInput).times(leverage).toFixed();
    return resolveScaleTotalSizeFromValue(
      {
        side: draft.side,
        startPrice: draft.scaleStartPrice,
        endPrice: draft.scaleEndPrice,
        totalOrders: draft.scaleTotalOrders,
        sizeSkew: draft.scaleSizeSkew,
        totalValue,
      },
      ctx.market,
    );
  }

  if (draft.orderBasis === "size") return safeBN(draft.sizeInput);
  const price = orderSizeReferencePrice(draft, ctx);
  if (price.lte(0)) return new BigNumber(0);
  if (draft.orderBasis === "value") return safeBN(draft.valueInput).div(price);
  // margin
  const leverage = safeBN(ctx.leverage ?? 0);
  if (!leverage.isFinite() || leverage.lte(0)) return new BigNumber(0);
  return safeBN(draft.marginInput).times(leverage).div(price);
}

/**
 * 数量出口：>0 才经 `market.formatSize` 对齐 HL lot（formatSize(0) 会抛，故 ≤0 直出 "0"）。
 * 也供下单区 TP/SL «$» 单位换算复用 base 数量（与提交路径同一解析，避免 UI 裸算）。
 */
export function resolveOrderSize(draft: OrderDraft, ctx: OrderSizeContext): string {
  const sizeBN = computeSizeBN(draft, ctx);
  if (sizeBN.lte(0)) return "0";
  try {
    return ctx.market.formatSize(sizeBN);
  } catch {
    // value/margin basis 可能在 lot 截断后归零；attached TP/SL 会由上层明确拦截。
    return "0";
  }
}

function formatPositiveOrderSize(market: PerpMarket, size: BigNumber): string {
  if (!size.isFinite() || size.lte(0)) return "";
  try {
    return market.formatSize(size);
  } catch {
    return "";
  }
}

/** 当前输入量相对当前方向 Max 的整数百分比；Max 缺失/为零时退化为 0。 */
export function resolveOrderSizeRatio(draft: OrderDraft, ctx: OrderSizeContext): number {
  const maxSize = draftMaxOrderSize(draft, ctx);
  if (!maxSize.isFinite() || maxSize.lte(0)) return 0;
  const ratio = BigNumber.max(
    0,
    BigNumber.min(100, computeSizeBN(draft, ctx).div(maxSize).times(100)),
  );
  return ratio.integerValue(BigNumber.ROUND_HALF_UP).toNumber();
}

/** 百分比滑块写回当前 basis 输入框；base size 先按市场数量精度向下规整。 */
export function orderDraftPatchForSizeRatio(
  draft: OrderDraft,
  ctx: OrderSizeContext,
  ratio: number,
): Partial<OrderDraft> {
  // 来源未到 / 持仓未知（SIG-183）不动用户输入；账户已到但无可减仓量 / 服务端零额度才是已知零。
  if (
    draft.reduceOnly
      ? ctx.account === undefined || ctx.positionUnknown === true
      : ctx.capacity === undefined
  )
    return {};
  const boundedRatio = BigNumber.max(0, BigNumber.min(100, safeBN(ratio)));
  const maxSize = draftMaxOrderSize(draft, ctx);
  if (!maxSize.isFinite() || maxSize.lt(0)) return {};
  if (maxSize.isZero()) {
    if (draft.orderBasis === "size") return { sizeInput: "" };
    return draft.orderBasis === "value" ? { valueInput: "" } : { marginInput: "" };
  }
  if (draft.orderBasis === "margin" && !ctx.canUseTradingMode) return {};
  const formattedSize = formatPositiveOrderSize(ctx.market, maxSize.times(boundedRatio).div(100));
  const size = safeBN(formattedSize);
  if (draft.orderBasis === "size") return { sizeInput: formattedSize };
  const price = orderSizeReferencePrice(draft, ctx);
  if (!price.isFinite() || price.lte(0)) {
    return draft.orderBasis === "value" ? { valueInput: "" } : { marginInput: "" };
  }
  const notional = size.times(price);
  if (draft.orderBasis === "value")
    return { valueInput: notional.isZero() ? "" : notional.toFixed() };
  const margin = notional.div(ctx.leverage);
  return { marginInput: margin.isZero() ? "" : margin.toFixed() };
}

export interface BookLevelFillIntent {
  readonly level: {
    readonly px: string;
    readonly total: string;
    readonly totalQuote: string;
  };
  readonly side: "bid" | "ask";
  readonly column: "price" | "size" | "total";
  readonly unit: "base" | "quote";
}

export interface BookLevelFillContext {
  readonly market: PerpMarket;
  readonly account?: AccountSummary;
  readonly capacity?: TradeCapacity;
}

/** 盘口逐列回填：Price 只改价；Size/Total 同时按显示单位回填累计量。 */
export function orderDraftPatchForBookLevel(
  draft: OrderDraft,
  ctx: BookLevelFillContext,
  intent: BookLevelFillIntent,
): Partial<OrderDraft> | null {
  const price = new BigNumber(intent.level.px);
  const total = new BigNumber(intent.level.total);
  const totalQuote = new BigNumber(intent.level.totalQuote);
  if (
    !price.isFinite() ||
    price.isLessThanOrEqualTo(0) ||
    !total.isFinite() ||
    total.isNegative() ||
    !totalQuote.isFinite() ||
    totalQuote.isNegative()
  ) {
    return null;
  }
  const tab =
    draft.tab === "market" ? "limit" : draft.tab === "stopMarket" ? "stopLimit" : draft.tab;
  const pricePatch = { price: intent.level.px, tab };
  if (intent.column === "price") return pricePatch;

  const position = ctx.account?.findPosition(ctx.market.coin);
  const maxSize = draft.reduceOnly
    ? ctx.account === undefined
      ? undefined
      : position === undefined
        ? new BigNumber(0)
        : draftMaxOrderSize(draft, ctx)
    : ctx.capacity?.maxTradeSizeFor(draft.side);
  const cappedSize = maxSize ? BigNumber.min(total, maxSize) : total;
  if (intent.unit === "quote") {
    const cappedQuote = maxSize ? BigNumber.min(totalQuote, maxSize.times(price)) : totalQuote;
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

/**
 * 市价平仓 pct→size 的唯一实现（纯 BigNumber，未格式化）。
 * pct 收敛进 [0,100]（>100 视作全平）；flat / pct≤0 → 0。
 */
export function closeSizeFromPct(position: Position, pct: number): BigNumber {
  if (pct <= 0) return new BigNumber(0);
  const ratio = BigNumber.min(pct, 100).dividedBy(100);
  return position.absSize.multipliedBy(ratio);
}

/** 平仓命令 → 数量；直接数量仍收敛到当前可平仓位，避免 reduce-only 订单越过持仓。 */
export function resolveCloseSize(position: Position, amount: CloseAmount): BigNumber {
  if (amount.size === undefined) return closeSizeFromPct(position, amount.pct);
  const selectedSize = new BigNumber(amount.size);
  if (selectedSize.isNaN()) return new BigNumber(0);
  return BigNumber.min(position.absSize, BigNumber.max(0, selectedSize));
}
