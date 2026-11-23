/**
 * useOrderDraft — 下单票据的草稿状态机（平台中立 headless；ADR-0065 Addendum 3 / Phase-2a）。
 *
 * 收「用户在票据上敲的原始输入」+ 选中侧的市价 / tick，吐「估算 + 下单意图」。**不提交、不签名、不碰 SDK**——
 * 提交口是 Phase-2b 的事，本 hook 的 `intent` 即那道 seam（照 perps `vars 即下单意图 → submit(vars)` 先例）。
 * **不建聚合**：Phase-2a 无写不变量可守，聚合（`PredictionOrderSession`）随提交路径一起生（ADR-0009 / ADR-0065 C）。
 *
 * 三条协议语义钉死本 hook 的形状（判官 = docs.polymarket.com）：
 * 1. **单位随 orderType × side 翻转**：limit 原生 shares（`size`）；market **buy 原生 USDC 金额**（`amount`）、
 *    sell 原生 shares。官方原文：「BUY: specify the dollar amount you want to spend / SELL: specify the
 *    number of shares you want to sell.」→ https://docs.polymarket.com/trading/orders/overview
 * 2. **「market」不是独立类型**：GTC/GTD = limit（挂单），FOK/FAK = market（吃单）。故 limit 意图带
 *    `orderType: "GTC"`（票据的 Expiration = Never 即 GTC），**market 意图不带类型**——FOK vs FAK 是
 *    提交策略、不是草稿决策，留 Phase-2b 定。
 * 3. **market 的反向量恒是估算**：真实成交吃盘口 ladder（`/book`，Phase-2 交易面），当前价只能粗估 →
 *    `estimate.estimated = true`，UI 必须标明。
 *
 * ⚠️ 零 `useEffect`：
 * - **限价默认值是派生、不是 state**——用户没碰过 → 跟随「对齐 tick 后的市价」。若用 effect 回灌 state，
 *   实时价每跳一次就会打断用户正在敲的限价（mockup 的 effect 正是此坑，只因喂静态假数据才没暴露）。
 * - **限价 state 自带 tokenId**：切到另一侧（Yes↔No / 换候选）时 token 不匹配 → 自动退回「没碰过」。
 *   既不需要壳层 `key` 重挂（那会连带冲掉用户选的 Market / 单位），又让陈旧限价**绝无可能漏到另一个
 *   token 上**（买错侧的价 = 直接是钱）。
 */
import { useState } from "react";
import type BigNumber from "bignumber.js";

import { safeBN, type Numeric } from "@sigla/shared-kernel";

import type { PredictionOrderIntent } from "../../../application/PredictionOrderIntent";
import {
  CENTS_PER_DOLLAR,
  isLimitCentsInputWithinTickPrecision,
  isPriceOnTick,
  orderCost,
  payoutIfWin,
  roundPriceToTick,
  sharesFromAmount,
} from "../../../domain/calculators/order/orderMath";

/** 挂单（GTC/GTD）vs 吃单（FOK/FAK）——官方语义，非「两种价格」。 */
export type PredictionOrderType = "limit" | "market";

/** 数量输入的单位：股数 or 现金（$）。哪个是「原生」随 orderType 变，见文件头 1。 */
export type PredictionAmountUnit = "shares" | "cash";

export interface UseOrderDraftInput {
  /** 选中侧的 clobTokenId（= 下单主键）。 */
  readonly tokenId: string;
  /** 选中侧当前市价（$/share ∈ 0..1；实时价或 REST 快照）。 */
  readonly marketPrice: BigNumber;
  /** 该 market 的 per-market tick；未到位 / 脏值 → null（不臆造 0.01）。 */
  readonly tickSize: BigNumber | null;
  /**
   * 可用买入力（链上 pUSD 余额）。**`null` = 未知（加载中 / 读失败 / 未登录），不是 0** ⇒ 不拦提交。
   *
   * 🔴 未知时**放行**（fail-open）：与 `ticketBalanceView`「读失败绝不退化成 $0.00」同一条原则——
   * 凭一次读失败就把用户的按钮按灰，是拿我们的故障去诬告用户没钱。真不够的话服务端会拒，
   * 壳层的拒单文案兜底（`classifyPredictionReject`）。
   */
  readonly availableBalance: BigNumber | null;
}

/**
 * 提交被什么挡住（`null` = 可提交）。
 *
 * **有序**：`amount`（还没输）→ `limit`（价不合法）→ `balance`（钱不够）。先报「你还没填」再报
 * 「你钱不够」，否则空票据一进来就先挨一句余额不足。
 */
export type PredictionSubmitBlock = "amount" | "limit" | "balance" | null;

export interface PredictionOrderEstimate {
  /** 买到的股数（limit = 精确；market = 按当前价估）。 */
  readonly shares: BigNumber;
  /** 花费 Total（$）。 */
  readonly cost: BigNumber;
  /** 全赢回报 To win（$）= shares × $1。 */
  readonly payoutIfWin: BigNumber;
  /** true = 数字是估算（market 吃 ladder，成交前不可知）→ UI 必须标明，不得冒充确定值。 */
  readonly estimated: boolean;
}

export interface PredictionOrderDraft {
  readonly orderType: PredictionOrderType;
  readonly setOrderType: (next: PredictionOrderType) => void;
  readonly unit: PredictionAmountUnit;
  /** 切单位：按生效价换算当前值，让「用户的钱」不在切换中凭空变化。 */
  readonly toggleUnit: () => void;
  /** 生效价（$/share）：limit = 限价；market = 当前市价。 */
  readonly effectivePrice: BigNumber;
  /** 限价输入框的显示值（美分文本；用户没碰过 → 跟随对齐 tick 后的市价）。 */
  readonly limitCentsText: string;
  readonly setLimitCentsText: (raw: string) => void;
  /** ±1 tick。 */
  readonly stepLimit: (direction: "up" | "down") => void;
  /** 失焦时把限价吸附回 tick 网格（用户可以自由敲，但离开时对齐）。 */
  readonly snapLimit: () => void;
  /** 数量输入框的显示值（单位 = `unit`）。 */
  readonly amountText: string;
  readonly setAmountText: (raw: string) => void;
  /** ±N，作用于**当前单位**（按钮文案 `−10/+100` 本就不带单位）。 */
  readonly stepAmount: (delta: Numeric) => void;
  readonly estimate: PredictionOrderEstimate;
  /** 限价是否落在 tick 网格 + 合法区间内（market 恒 true——吃单不挂价）。 */
  readonly isLimitValid: boolean;
  /** 提交被什么挡住；壳层据此选 CTA 文案 / 内联提示。`null` = 放行。 */
  readonly submitBlock: PredictionSubmitBlock;
  /** `submitBlock === null` 的别名（保留既有读法）。 */
  readonly canSubmit: boolean;
  /** 可提交 → 下单意图；否则 null。Phase-2a 无人消费提交，这里是 seam 本体。 */
  readonly intent: PredictionOrderIntent | null;
}

/** 只保留数字与小数点（用户输入路径的第一道闸：防 `BigNumber("abc")` = NaN）。 */
function sanitizeDecimal(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, "");
  const [head, ...rest] = cleaned.split(".");
  return rest.length > 0 ? `${head}.${rest.join("")}` : cleaned;
}

/** 空 / 纯小数点 → 0（显示为空，算作 0，不炸）。 */
function toAmount(text: string): BigNumber {
  return safeBN(text === "" || text === "." ? 0 : text);
}

export function useOrderDraft(input: UseOrderDraftInput): PredictionOrderDraft {
  const { tokenId, marketPrice, tickSize } = input;

  const [orderType, setOrderType] = useState<PredictionOrderType>("limit");
  const [unit, setUnit] = useState<PredictionAmountUnit>("shares");
  /**
   * 用户敲过的限价 + 它属于哪个 token。null / token 不匹配 = 没碰过 → 跟随市价（见文件头 ⚠️）。
   * 带 tokenId 是要害：切侧后旧限价必须失效，不能拿 Yes 的 62¢ 去挂 No。
   */
  const [touchedLimit, setTouchedLimit] = useState<{
    readonly tokenId: string;
    readonly cents: string;
  } | null>(null);
  const [amountInput, setAmountInput] = useState("");

  const limitCentsInput = touchedLimit?.tokenId === tokenId ? touchedLimit.cents : null;
  const setLimitCentsInput = (cents: string) => setTouchedLimit({ tokenId, cents });

  const tick = tickSize !== null && tickSize.isGreaterThan(0) ? tickSize : null;
  const snappedMarketPrice = tick ? roundPriceToTick(marketPrice, tick) : marketPrice;
  const limitPrice =
    limitCentsInput === null ? snappedMarketPrice : toAmount(limitCentsInput).div(CENTS_PER_DOLLAR);
  const effectivePrice = orderType === "market" ? marketPrice : limitPrice;
  const limitCentsText = limitCentsInput ?? snappedMarketPrice.times(CENTS_PER_DOLLAR).toString();

  const amount = toAmount(amountInput);
  const shares = unit === "shares" ? amount : sharesFromAmount(amount, effectivePrice);
  const cost = unit === "cash" ? amount : orderCost(amount, effectivePrice);

  const estimate: PredictionOrderEstimate = {
    shares,
    cost,
    payoutIfWin: payoutIfWin(shares),
    estimated: orderType === "market",
  };

  const isLimitValid = orderType === "market" || (tick !== null && isPriceOnTick(limitPrice, tick));

  /**
   * 余额门：**签名之前**就把「钱不够」拦下来。
   *
   * 🔴 这条曾经缺席，代价是用户看着同一张票据上写着 Balance $7.44、输入 $10、按钮照亮、签完名，
   * 才等回来一个 400。买入力早就在手边（链上 `balanceOf`，不是 CLOB 的 `/balance-allowance` 缓存），
   * 不接进门本身就是债。
   *
   * market 单的 `cost` 是估算（吃 ladder，见 `estimate.estimated`）⇒ 这道门也只能是估算门：
   * 它拦的是「明显不够」，不保证边界精确；真正的裁决权永远在服务端回执。
   */
  const insufficientBalance =
    input.availableBalance !== null && input.availableBalance.isLessThan(cost);

  const submitBlock: PredictionSubmitBlock = !amount.isGreaterThan(0)
    ? "amount"
    : !isLimitValid
      ? "limit"
      : insufficientBalance
        ? "balance"
        : null;
  const canSubmit = submitBlock === null;

  const intent: PredictionOrderIntent | null = !canSubmit
    ? null
    : orderType === "limit"
      ? { kind: "limit", tokenId, side: "BUY", price: limitPrice, size: shares, orderType: "GTC" }
      : { kind: "market", tokenId, side: "BUY", amount: cost };

  return {
    orderType,
    setOrderType,
    unit,
    toggleUnit: () => {
      const next = unit === "shares" ? "cash" : "shares";
      const converted =
        next === "cash"
          ? orderCost(amount, effectivePrice)
          : sharesFromAmount(amount, effectivePrice);
      setUnit(next);
      setAmountInput(amount.isZero() ? "" : converted.decimalPlaces(2).toString());
    },
    effectivePrice,
    limitCentsText,
    /**
     * 输入期闸（ADR-0140 决策 7 例外条款，SIGLA-810）：tick 已知时，超其精度的小数位
     * 不进 state（视觉静默，无可见错误）；tick 未知 / 加载中 / 加载失败时闸不生效——
     * `isLimitCentsInputWithinTickPrecision(text, null)` 恒放行，交给提交期 `isLimitValid` 兜底。
     */
    setLimitCentsText: (raw) => {
      const sanitized = sanitizeDecimal(raw);
      if (!isLimitCentsInputWithinTickPrecision(sanitized, tick)) return;
      setLimitCentsInput(sanitized);
    },
    stepLimit: (direction) => {
      if (!tick) return;
      const step = tick.times(CENTS_PER_DOLLAR);
      const next = toAmount(limitCentsText)[direction === "up" ? "plus" : "minus"](step);
      setLimitCentsInput(
        roundPriceToTick(next.div(CENTS_PER_DOLLAR), tick).times(CENTS_PER_DOLLAR).toString(),
      );
    },
    snapLimit: () => {
      if (!tick || limitCentsInput === null) return;
      setLimitCentsInput(roundPriceToTick(limitPrice, tick).times(CENTS_PER_DOLLAR).toString());
    },
    amountText: amountInput,
    setAmountText: (raw) => setAmountInput(sanitizeDecimal(raw)),
    stepAmount: (delta) => {
      const next = amount.plus(safeBN(delta));
      setAmountInput(next.isLessThanOrEqualTo(0) ? "" : next.toString());
    },
    estimate,
    isLimitValid,
    submitBlock,
    canSubmit,
    intent,
  };
}
