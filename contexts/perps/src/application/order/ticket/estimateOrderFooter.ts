/**
 * `estimateOrderFooter` —— 下单面板底部 buy/sell 双列摘要的估算（经 `@sigla/perps` MarginService）。
 *
 * 买卖两侧分别按可成交参考价算 `liquidationPrice`；Cost / Max 按订单名义价格算，
 * 避免穿过盘口的一侧把实时 mid 误用到限价单保证金展示。
 * 纯函数；金融数值全程 BigNumber，出口仍是 BigNumber（组件再经 `PerpMarket.format*` 展示）。
 */
import BigNumber from "bignumber.js";

import type { AccountAbstractionMode } from "@sigla/account";
import { safeBN } from "@sigla/shared-kernel";

import {
  isScale,
  isTrailingStop,
  needsLimitPrice,
  triggerSpec,
} from "../../../domain/calculators/orderDraftSelectors";
import {
  computeScaleLadder,
  type resolveScaleReferencePrice,
  type ScaleLadder,
} from "../../../domain/calculators/scaleLadder";
import type { AccountSummary } from "../../../domain/entities/AccountSummary";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { MarginMode, Position } from "../../../domain/entities/Position";
import type { TradeCapacity } from "../../../domain/entities/TradeCapacity";
import type { OrderDraft } from "../../../domain/value-objects/orderDraftTypes";
import {
  MarginService,
  type OrderBookSnapshot,
  type OrderMarginEstimate,
} from "../../margin/MarginService";
import {
  draftMaxReferencePrice,
  resolveOrderSize,
  type OrderSizeContext,
} from "../submit/OrderSubmission";
import { resolveMaxOrderSize } from "./maxOrderSize";

export interface OrderFooterCalculations {
  readonly scaleLadder: typeof computeScaleLadder;
  readonly scaleReference?: typeof resolveScaleReferencePrice;
  readonly buy: (inputs: ReadonlyArray<unknown>, calculate: () => SideEstimate) => SideEstimate;
  readonly sell: (inputs: ReadonlyArray<unknown>, calculate: () => SideEstimate) => SideEstimate;
}

export interface OrderFooterInput {
  readonly market: PerpMarket;
  readonly account?: AccountSummary;
  readonly accountMode?: AccountAbstractionMode;
  readonly leverage: number;
  readonly marginMode: MarginMode;
  /** 已解析的下单数量（base coin）。 */
  readonly size: string;
  /** Cost / Max 使用的订单价格；限价单保持用户限价，不受可成交侧实时价影响。 */
  readonly costPrice: string;
  /** 买侧执行价 / 卖侧执行价。 */
  readonly buyPrice: string;
  readonly sellPrice: string;
  /** 强平价锚点（HL `markPx`）；缺省回退各侧执行价。 */
  readonly markPrice?: string;
  /** 用户限价（市价 / 条件单为 null）：挂被动侧时顶替锚点。 */
  readonly limitPrice?: string | null;
  /** Max 被动侧换算参考价（Scale 为阶梯加权均价）；缺省回退 `limitPrice`，不影响强平价锚点。 */
  readonly maxReferencePrice?: string | null;
  /** 该 coin 上的现有持仓；强平价按「下单后净持仓」算（SIGLA-66）。 */
  readonly position?: Position;
  /** reduce-only 勾选：有效 size 钳到现有仓量。 */
  readonly reduceOnly?: boolean;
  /** 逐方向额度（HL `activeAssetData`）：Max 一栏的来源（SIGLA-70）。 */
  readonly capacity?: TradeCapacity;
  /** 盘口快照：强平价的 `totalNtlPos` 取 walk 的 clearing price；缺盘口 ⇒ 强平价 null（SIGLA-97）。 */
  readonly book?: OrderBookSnapshot;
  /** mid：市价单 walk 边界（mid × (1 ± maxSlippage)）的基准。 */
  readonly midPrice?: string | null;
  /** 市价单最大滑点（bps）；条件单不传 ⇒ 走 HL 默认 8%（官方口径）。 */
  readonly maxSlippageBps?: number;
  /** 需要展示 Order Value 时的估值锚点；缺省表示该订单类型不展示。 */
  readonly orderValuePrice?: string | null;
  /** footer 保证金字段的明确产品语义；普通订单缺省沿用 Cost。 */
  readonly marginRequirementKind?: OrderFooterMarginRequirementKind;
}

export interface OrderFooterDraftInput {
  readonly canUseTradingMode: boolean;
  readonly market: PerpMarket;
  readonly draft: OrderDraft;
  readonly account?: AccountSummary;
  readonly accountMode?: AccountAbstractionMode;
  readonly leverage: number;
  readonly marginMode: MarginMode;
  readonly markPrice?: string;
  readonly midPrice?: string | null;
  /** 逐方向额度（HL `activeAssetData`）：Max 与滑杆分母共用（SIGLA-70）。 */
  readonly capacity?: TradeCapacity;
  /** 盘口快照（复用 `useOrderBook` 的 refcount 订阅，不新开连接，ADR-0008）。 */
  readonly book?: OrderBookSnapshot;
  /** 用户设置的最大滑点（bps）；只对**下单区市价单**生效，条件单走默认值（SIGLA-67 三桶）。 */
  readonly maxSlippageBps?: number;
  /** HIP-3 市场的持仓（SIGLA-1310）：`account` 查不到时的替代来源，见 {@link OrderSizeContext.dexPosition}。 */
  readonly dexPosition?: Position;
}

export interface SideEstimate {
  /** 下单后净持仓的预估强平价；`null` = 净仓为 0 / 无解 → UI 印 `N/A`（与未连钱包的 `--` 不同）。 */
  readonly liquidationPrice: BigNumber | null;
  /** 本单全额初始保证金（名义价值 ÷ 杠杆），不抵扣已有持仓且恒非负。 */
  readonly cost: BigNumber;
  /** 最大可开数量（base coin）。 */
  readonly maxSize: BigNumber;
  /** 同一 cost price 下的完整保证金估算，供多壳确认面复用。 */
  readonly orderEstimate: OrderMarginEstimate;
}

export type OrderFooterMarginRequirementKind = "cost" | "estimatedMarginRequired";

export interface OrderFooterMarginRequirement {
  readonly kind: OrderFooterMarginRequirementKind;
  readonly buy: BigNumber;
  readonly sell: BigNumber;
}

export interface OrderFooterEstimate {
  readonly buy: SideEstimate;
  readonly sell: SideEstimate;
  /** 订单名义价值；null 表示该订单类型不展示 Order Value。 */
  readonly orderValue: BigNumber | null;
  /** 立即单 vs 条件单的保证金取值路径；壳统一展示 Margin Required。 */
  readonly marginRequirement: OrderFooterMarginRequirement;
}

export function orderFooterMarginRequirementKind(
  tab: OrderDraft["tab"],
): OrderFooterMarginRequirementKind {
  // Trailing Stop 与条件单同类：提交时不立即成交，展示的是「触发后要占多少保证金」的估算。
  return triggerSpec(tab) === null && !isTrailingStop(tab) ? "cost" : "estimatedMarginRequired";
}

function sideEstimate(
  input: OrderFooterInput,
  side: "long" | "short",
  price: string,
): SideEstimate {
  // exactOptionalPropertyTypes：account 为 undefined 时须省略该键，不能显式传 undefined。
  const estimateAt = (estimatePrice: string) =>
    MarginService.estimateForOrder({
      market: input.market,
      side,
      size: input.size,
      price: estimatePrice,
      leverage: input.leverage,
      marginMode: input.marginMode,
      ...(input.account ? { account: input.account } : {}),
      ...(input.accountMode ? { accountMode: input.accountMode } : {}),
      ...(input.markPrice !== undefined ? { markPrice: input.markPrice } : {}),
      ...(input.limitPrice !== undefined ? { limitPrice: input.limitPrice } : {}),
      ...(input.position ? { position: input.position } : {}),
      ...(input.reduceOnly !== undefined ? { reduceOnly: input.reduceOnly } : {}),
      ...(input.book ? { book: input.book } : {}),
      ...(input.midPrice ? { midPrice: input.midPrice } : {}),
      ...(input.maxSlippageBps !== undefined ? { maxSlippageBps: input.maxSlippageBps } : {}),
    });
  const liquidationEstimate = estimateAt(price);
  const costEstimate = safeBN(price).eq(input.costPrice)
    ? liquidationEstimate
    : estimateAt(input.costPrice);
  // Max：普通单取服务端逐方向上限（SIGLA-70），reduce-only 取该方向可减量（SIGLA-65）；
  // 两者都缺（未连钱包 / 首帧未到 / 无仓）时降级为 0（官方同款 `?? 0`）。
  const reduceOnly = input.reduceOnly === true;
  const maxSize = resolveMaxOrderSize({
    side: side === "long" ? "buy" : "sell",
    reduceOnly,
    ...(input.capacity ? { capacity: input.capacity } : {}),
    ...(input.position ? { position: input.position } : {}),
    ...(input.maxReferencePrice !== undefined
      ? { limitPrice: input.maxReferencePrice }
      : input.limitPrice !== undefined
        ? { limitPrice: input.limitPrice }
        : {}),
  });

  return {
    liquidationPrice: liquidationEstimate.liquidationPrice,
    cost: costEstimate.initialMargin,
    maxSize,
    orderEstimate: costEstimate,
  };
}

interface ReferencePrices {
  readonly costPrice: string;
  readonly buyPrice: string;
  readonly sellPrice: string;
  /** 用户限价（市价单为 null）：强平价锚点的被动侧顶替判据。 */
  readonly limitPrice: string | null;
}

function resolveReferencePrices(input: OrderFooterDraftInput): ReferencePrices | null {
  // Chase 首腿价随 BBO 每秒重定，官方 footer 不跟它走：PONS（价差 ~0.7%）同刻实测 Buy / Sell 两侧
  // Order Value ÷ size 都停在 mid，与 chase price 偏离 0.0006~0.0014（SIGLA-1123）——与市价单同口径。
  if (input.draft.tab === "market" || input.draft.tab === "chase") {
    const midPrice = safeBN(input.midPrice);
    if (midPrice.lte(0)) return null;
    const price = midPrice.toFixed();
    return { costPrice: price, buyPrice: price, sellPrice: price, limitPrice: null };
  }

  // 条件市价单（Stop / Take Market）也落这里按 mark 估（= Order Value ÷ 杠杆，与官方同口径，SIGLA-1117）：
  // 触发后是市价单，成交价不由 trigger 决定；HL 初始保证金按 mark 名义额定义
  // （https://hyperliquid.gitbook.io/hyperliquid-docs/trading/margining）。trigger 未填也出值；
  // 缺 mark 不拿 trigger 顶替。强平价本就不读这个价（锚 mark、名义额走盘口 walk）。
  if (!needsLimitPrice(input.draft.tab)) {
    const marketPrice = safeBN(input.markPrice);
    if (marketPrice.lte(0)) return null;
    const price = marketPrice.toFixed();
    return { costPrice: price, buyPrice: price, sellPrice: price, limitPrice: null };
  }

  const limitPrice = safeBN(input.draft.price);
  if (limitPrice.lte(0)) return null;
  const limit = limitPrice.toFixed();

  // 普通限价单可按限价或更优价成交：穿过盘口的一侧按实时 mid 估算，挂单侧仍按用户限价。
  // 条件限价单尚未触发，不能拿当前 mid 代替未来触发后的执行价。
  const midPrice = safeBN(input.midPrice);
  if (input.draft.tab !== "limit" || midPrice.lte(0)) {
    return { costPrice: limit, buyPrice: limit, sellPrice: limit, limitPrice: limit };
  }

  return {
    costPrice: limit,
    buyPrice: BigNumber.minimum(limitPrice, midPrice).toFixed(),
    sellPrice: BigNumber.maximum(limitPrice, midPrice).toFixed(),
    limitPrice: limit,
  };
}

/**
 * Scale 阶梯 → 等价单笔订单（数量 = 逐腿舍入后总量，价格 = 逐腿总名义额 ÷ 该总量）。
 * 两者相乘恰好还原 `ladder.totalNotional`，所以 MarginService 拿到的名义额与真正发出去的子单集合一致；
 * 结构非法 / 全部子单被 floor 成 0 时返回 null（footer 整体塌成不可估算）。
 */
function scaleEquivalentOrder(ladder: ScaleLadder): { size: string; price: string } | null {
  if (!ladder.valid) return null;
  const totalSize = ladder.suborders.reduce(
    (total, suborder) => total.plus(suborder.size),
    new BigNumber(0),
  );
  if (!totalSize.gt(0)) return null;
  return { size: totalSize.toFixed(), price: ladder.totalNotional.div(totalSize).toFixed() };
}

export function estimateOrderFooterFromDraft(
  input: OrderFooterDraftInput,
  calculations?: OrderFooterCalculations,
): OrderFooterEstimate | null {
  if (
    input.draft.orderBasis === "size" &&
    input.draft.sizeInput !== "" &&
    !input.market.isValidSizeLot(input.draft.sizeInput)
  ) {
    return null;
  }
  if (
    needsLimitPrice(input.draft.tab) &&
    (input.draft.price === "" || !input.market.isValidPriceTick(input.draft.price))
  ) {
    return null;
  }

  // mark / mid 必须喂进来：value / margin 两个 basis 的 size 折算对**市价类**取 `ctx.mark ?? ctx.mid`
  // （见 orderSizeReferencePrice），缺了就当价格 0 → size 0 → 整个 estimate 返回 null，
  // 表现为切到 USDT / Margin 单位后 footer 与确认框的 Order value / Margin / 强平价全塌成 "—"。
  const sizeContext: OrderSizeContext = {
    market: input.market,
    leverage: input.leverage,
    marginMode: input.marginMode,
    canUseTradingMode: input.canUseTradingMode,
    ...(input.markPrice !== undefined ? { mark: input.markPrice } : {}),
    ...(input.midPrice ? { mid: input.midPrice } : {}),
    ...(input.account ? { account: input.account } : {}),
    ...(input.capacity ? { capacity: input.capacity } : {}),
    ...(input.dexPosition ? { dexPosition: input.dexPosition } : {}),
    ...(calculations?.scaleReference
      ? { calculateScaleReference: calculations.scaleReference }
      : {}),
  };

  // Scale 恒按阶梯自估（SIGLA-495）：它不是限价 tab，走通用分支会把三个参考价全钉到 markPrice，
  // 于是 Order value / Cost / Margin 全按 mark 估——而实际发出去的是一组 limit 子单。
  // 把阶梯坍缩成「同名义额的等价单笔」（size = 逐腿舍入后总量，price = 总名义额 ÷ 该总量）后
  // 交给同一个 MarginService，既拿回逐腿真值，又保留净持仓 / reduce-only 的抵扣语义。
  const scaleLadder = isScale(input.draft.tab)
    ? (calculations?.scaleLadder ?? computeScaleLadder)(
        {
          side: input.draft.side,
          startPrice: input.draft.scaleStartPrice,
          endPrice: input.draft.scaleEndPrice,
          totalOrders: input.draft.scaleTotalOrders,
          sizeSkew: input.draft.scaleSizeSkew,
          totalSize: resolveOrderSize(input.draft, sizeContext),
        },
        input.market,
      )
    : null;
  const scaleEquivalent = scaleLadder === null ? null : scaleEquivalentOrder(scaleLadder);
  if (scaleLadder !== null && scaleEquivalent === null) return null;

  const prices = scaleEquivalent
    ? {
        costPrice: scaleEquivalent.price,
        buyPrice: scaleEquivalent.price,
        sellPrice: scaleEquivalent.price,
        limitPrice: null,
      }
    : resolveReferencePrices(input);
  if (prices === null) return null;

  const size =
    scaleEquivalent?.size ??
    resolveOrderSize({ ...input.draft, price: prices.costPrice }, sizeContext);
  if (safeBN(size).lte(0)) return null;

  // 强平价按「下单后净持仓」算 → 必须把该 coin 的现有持仓喂进去（SIGLA-66 / ADR-0101）。
  // HIP-3 市场主 DEX 摘要查不到仓位，改走 input.dexPosition（SIGLA-1310）。
  const position = input.market.isMainDex
    ? input.account?.findPosition(input.market.coin)
    : input.dexPosition;

  const trigger = triggerSpec(input.draft.tab);
  const isConditional = trigger !== null;
  const orderValuePrice = scaleEquivalent
    ? scaleEquivalent.price
    : input.draft.tab === "market" || input.draft.tab === "chase"
      ? prices.costPrice
      : input.draft.tab === "limit" || isConditional
        ? prices.costPrice
        : // Trailing Stop 无用户价格，名义额锚点用服务端 mark（同市价单口径）。
          isTrailingStop(input.draft.tab)
          ? (input.markPrice ?? null)
          : null;
  return estimateOrderFooter(
    {
      market: input.market,
      leverage: input.leverage,
      marginMode: input.marginMode,
      size,
      ...prices,
      orderValuePrice,
      maxReferencePrice: draftMaxReferencePrice(
        input.draft,
        input.market,
        calculations?.scaleReference,
      ),
      marginRequirementKind: orderFooterMarginRequirementKind(input.draft.tab),
      reduceOnly: input.draft.reduceOnly,
      ...(input.book ? { book: input.book } : {}),
      // 滑点设置只喂下单区市价单；条件单官方一律走默认 8%（`maxSlippage` 传 null）。
      ...(input.draft.tab === "market" && input.maxSlippageBps !== undefined
        ? { maxSlippageBps: input.maxSlippageBps }
        : {}),
      ...(input.markPrice !== undefined ? { markPrice: input.markPrice } : {}),
      ...(input.midPrice ? { midPrice: input.midPrice } : {}),
      ...(position ? { position } : {}),
      ...(input.account ? { account: input.account } : {}),
      ...(input.accountMode ? { accountMode: input.accountMode } : {}),
      ...(input.capacity ? { capacity: input.capacity } : {}),
    },
    calculations,
  );
}

export function estimateOrderFooter(
  input: OrderFooterInput,
  calculations?: OrderFooterCalculations,
): OrderFooterEstimate {
  const dependencies = [
    input.market,
    input.account,
    input.accountMode,
    input.leverage,
    input.marginMode,
    input.size,
    input.costPrice,
    input.markPrice,
    input.limitPrice,
    input.maxReferencePrice,
    input.position,
    input.reduceOnly,
    input.capacity,
    input.midPrice,
    input.maxSlippageBps,
  ];
  const calculateBuy = () => sideEstimate(input, "long", input.buyPrice);
  const calculateSell = () => sideEstimate(input, "short", input.sellPrice);
  // walk 只读取成交对手侧；另一侧盘口变化不重新计算该方向保证金。
  const buy =
    calculations?.buy([...dependencies, input.buyPrice, input.book?.asks], calculateBuy) ??
    calculateBuy();
  const sell =
    calculations?.sell([...dependencies, input.sellPrice, input.book?.bids], calculateSell) ??
    calculateSell();
  const orderValuePrice = safeBN(input.orderValuePrice);
  const size = safeBN(input.size);
  return {
    buy,
    sell,
    orderValue:
      orderValuePrice.isFinite() && orderValuePrice.gt(0) && size.isFinite() && size.gt(0)
        ? orderValuePrice.times(size)
        : null,
    marginRequirement: {
      kind: input.marginRequirementKind ?? "cost",
      buy: buy.cost,
      sell: sell.cost,
    },
  };
}
