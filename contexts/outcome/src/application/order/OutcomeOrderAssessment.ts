/**
 * assessOutcomeOrderDraft — outcome 下单草稿评估（镜像 spot `assessSpotOrderDraft`）。
 *
 * outcome 专属差异（ADR-0031）：
 * - 价 clamp 到 (0,1)（market 滑点后可能越界）；
 * - 报价 / 余额 / minNotional 一律按 quoteToken（USDC/USDH，非恒 USDC）；
 * - 卖出 = 平仓所持 share，**不能裸卖空** → 卖单 size 上限 = 持仓 share（限价+市价都拦）；
 * - 信息行派生（订单价值 / 若获胜派付）随评估一并算出（金融算术全程 BigNumber）。
 */
import BigNumber from "bignumber.js";

import { floorHlSizeToLot, isValidHlSizeLot, safeBN } from "@sigla/shared-kernel";

import type { OutcomeMarket } from "../../domain/entities/OutcomeMarket";
import type { OutcomeSide } from "../../domain/value-objects/OutcomeSide";

export type OutcomeOrderType = "limit" | "market";

/** 限价单 TIF 三态（市价单恒 FrontendMarket，不进草稿）。 */
export type OutcomeTimeInForce = "Gtc" | "Ioc" | "Alo";

export interface OutcomeOrderDraft {
  side: "buy" | "sell";
  /** Yes / No 子选择（面板内，不进 URL）。 */
  outcomeSide: OutcomeSide;
  orderType: OutcomeOrderType;
  /** size=share 数量输入；value=quoteToken 金额输入。 */
  orderBasis: "size" | "value";
  sizeInput: string;
  /** quoteToken 金额输入（orderBasis==="value" 时使用）。 */
  valueInput: string;
  price: string;
  /** 限价单 TIF；市价单忽略。 */
  tif: OutcomeTimeInForce;
}

export interface AssessOutcomeOrderContext {
  market: OutcomeMarket;
  /** quoteToken 可用余额（买入用）。 */
  availableQuote: BigNumber;
  /** 当前所选 side token 的可用持仓 share（卖出上限）。 */
  availableShares: BigNumber;
  /** 当前所选 side coin 的 mid（市价单用；allMids 直读，No 侧亦有独立 key）。 */
  mid?: string;
}

export type OutcomeOrderBlocker =
  | "missingSize"
  | "invalidSizeLot"
  | "missingPrice"
  | "invalidPrice"
  | "missingMid"
  | "insufficientBalance"
  | "belowMinNotional";

/** 下单面可聚焦的输入格（ADR-0107 Addendum B2）；落不到输入格的问题由元数据表归到 `"form"`。 */
export type OutcomeOrderIssueField = "price" | "size";

/** 市价单默认滑点（bps）：构造 IOC 限价时把 mid 上/下调；与 minNotional 预校验共用此口径。 */
const MARKET_SLIPPAGE_BPS = 800;

export interface OutcomeLimitOrderVars {
  kind: "limit";
  market: OutcomeMarket;
  side: "buy" | "sell";
  outcomeSide: OutcomeSide;
  size: string;
  price: string;
  tif: OutcomeTimeInForce;
}

export interface OutcomeMarketOrderVars {
  kind: "market";
  market: OutcomeMarket;
  side: "buy" | "sell";
  outcomeSide: OutcomeSide;
  size: string;
  mid: string;
  slippageBps: number;
}

export type OutcomePlaceOrderVars = OutcomeLimitOrderVars | OutcomeMarketOrderVars;

export interface OutcomeOrderAssessment {
  canSubmit: boolean;
  blockers: OutcomeOrderBlocker[];
  vars: OutcomePlaceOrderVars | null;
  /** 折算 + lot 截断后的实际下单 share；无有效 size → null。 */
  effectiveSize: string | null;
  /** 订单价值（quoteToken）= size × 提交价；无法定价时 null。 */
  orderValue: string | null;
  /** 实际提交价（市价 = mid 含滑点后量化的 IOC 限价；限价 = 量化后的挂价）；无法定价时 null。 */
  executionPrice: string | null;
  /** 若所选 side 获胜的派付（quoteToken）= 持有 share 数（每 share 结算 1）；= effectiveSize。 */
  payoutIfWin: string | null;
}

export { MARKET_SLIPPAGE_BPS as OUTCOME_MARKET_SLIPPAGE_BPS };

/**
 * 市价单实际提交的 IOC 限价 = mid 经滑点调整（buy 上调 / sell 下调）后套 HL 价格格式。
 * 规整走「协议量化」门（side 必填，ADR-0134 决策 1）；该门内含 clamp 到 (0,1)，
 * 故滑点越界自动收敛到合法 tick。
 * 提交（OutcomeOrderForm）与 minNotional 预校验共用，保证前端判断口径 == 上链订单。
 */
export function resolveOutcomeMarketPrice(
  market: OutcomeMarket,
  mid: string,
  side: "buy" | "sell",
  slippageBps: number,
): string {
  const slip = new BigNumber(slippageBps).dividedBy(10000);
  const factor = side === "buy" ? new BigNumber(1).plus(slip) : new BigNumber(1).minus(slip);
  return market.roundToValidTick(safeBN(mid).multipliedBy(factor), side);
}

/** 按给定价位算当前方向可下份额上限（floor 到 lot）：买 = 可用报价 ÷ 价，卖 = 可用份额。 */
export function outcomeMaxOrderSize(
  side: OutcomeOrderDraft["side"],
  price: BigNumber,
  ctx: Pick<AssessOutcomeOrderContext, "market" | "availableQuote" | "availableShares">,
): BigNumber {
  if (side === "sell") return floorHlSizeToLot(ctx.availableShares, ctx.market.szDecimals);
  if (!price.isFinite() || price.lte(0)) return new BigNumber(0);
  return floorHlSizeToLot(ctx.availableQuote.div(price), ctx.market.szDecimals);
}

export function resolveOutcomeOrderSize(
  draft: OutcomeOrderDraft,
  ctx: AssessOutcomeOrderContext,
): string {
  const { market } = ctx;

  if (draft.orderBasis === "value" && draft.valueInput !== "") {
    // 买入预算按实际 IOC 上限折算，不能按 mid 多买后在滑点内超支。
    // Outcome 买入协议费为 0、买单不附 builder；不用扣卖出费率（trading/fees#outcome-tokens）。
    const priceStr =
      draft.orderType === "limit"
        ? draft.price
        : ctx.mid
          ? resolveOutcomeMarketPrice(market, ctx.mid, draft.side, MARKET_SLIPPAGE_BPS)
          : "";
    if (!priceStr) return "";
    const price = safeBN(priceStr);
    if (price.lte(0) || price.isNaN()) return "";
    const size = safeBN(draft.valueInput).dividedBy(price);
    return size.isNaN() ? "" : floorHlSizeToLot(size, market.szDecimals).toString();
  }

  return draft.sizeInput;
}

export function assessOutcomeOrderDraft(
  draft: OutcomeOrderDraft,
  ctx: AssessOutcomeOrderContext,
): OutcomeOrderAssessment {
  const { market } = ctx;
  const blockers: OutcomeOrderBlocker[] = [];

  const rawSize = safeBN(resolveOutcomeOrderSize(draft, ctx));
  const flooredSize = floorHlSizeToLot(rawSize, market.szDecimals);
  const effectiveSize = flooredSize.gt(0) ? flooredSize.toString() : null;
  // 派付 = 持有 share 数（每 share 结算 1 quoteToken）；与 effectiveSize 同值，语义不同行展示。
  const payoutIfWin = effectiveSize;

  if (rawSize.isNaN() || rawSize.lte(0)) {
    blockers.push("missingSize");
  } else if (!isValidHlSizeLot(rawSize, market.szDecimals)) {
    blockers.push("invalidSizeLot");
  }

  const rawPrice = safeBN(draft.price);
  if (draft.orderType === "limit") {
    // 空限价 = 空必填（等提交尝试才亮）；填了但非法 / 不合 tick 才是 invalidPrice。
    if (draft.price === "") {
      blockers.push("missingPrice");
    } else if (!market.isValidPriceTick(rawPrice)) {
      blockers.push("invalidPrice");
    }
  } else if (!ctx.mid) {
    blockers.push("missingMid");
  }

  // 实际提交价（价/mid 齐备才可定价）→ 订单价值；blocker 早返回前先算好供信息行展示。
  const execPrice =
    draft.orderType === "limit"
      ? market.isValidPriceTick(rawPrice)
        ? market.roundToValidTick(rawPrice, draft.side)
        : null
      : ctx.mid
        ? resolveOutcomeMarketPrice(market, ctx.mid, draft.side, MARKET_SLIPPAGE_BPS)
        : null;
  const notional =
    execPrice !== null && flooredSize.gt(0) ? flooredSize.multipliedBy(safeBN(execPrice)) : null;
  const orderValue = notional !== null ? notional.toString() : null;

  if (blockers.length > 0) {
    return {
      canSubmit: false,
      blockers,
      vars: null,
      effectiveSize,
      orderValue,
      executionPrice: execPrice,
      payoutIfWin,
    };
  }

  // size 合法 + 价/mid 齐备：余额 + minNotional 校验（口径与提交一致）。
  // 卖出不能裸卖空 → 限价+市价都拦持仓上限；买入仅限价拦（市价成交价不定，交 HL 兜底）。
  if (draft.side === "sell") {
    if (flooredSize.gt(ctx.availableShares)) blockers.push("insufficientBalance");
  } else if (draft.orderType === "limit" && notional !== null && notional.gt(ctx.availableQuote)) {
    blockers.push("insufficientBalance");
  }

  if (notional !== null && notional.lt(market.minNotional)) {
    blockers.push("belowMinNotional");
  }

  if (blockers.length > 0) {
    return {
      canSubmit: false,
      blockers,
      vars: null,
      effectiveSize,
      orderValue,
      executionPrice: execPrice,
      payoutIfWin,
    };
  }

  const vars: OutcomePlaceOrderVars =
    draft.orderType === "limit"
      ? {
          kind: "limit",
          market,
          side: draft.side,
          outcomeSide: draft.outcomeSide,
          size: market.formatSize(rawSize),
          price: execPrice!,
          tif: draft.tif,
        }
      : {
          kind: "market",
          market,
          side: draft.side,
          outcomeSide: draft.outcomeSide,
          size: market.formatSize(rawSize),
          mid: ctx.mid!,
          slippageBps: MARKET_SLIPPAGE_BPS,
        };

  return {
    canSubmit: true,
    blockers: [],
    vars,
    effectiveSize,
    orderValue,
    executionPrice: execPrice,
    payoutIfWin,
  };
}
