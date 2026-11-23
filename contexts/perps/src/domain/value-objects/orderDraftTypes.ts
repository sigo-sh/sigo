/**
 * Order Draft 类型 —— 下单面板的**可编辑输入值对象**。
 *
 * 状态由 headless Zustand store 持有；application 将它作为跨壳提交评估输入契约。
 * 它允许 partial / 串型 / NaN，且不是带 identity 的 domain entity。`orderBasis`
 * 是输入便利概念，HL 协议无此物——它在 PlaceOrder Mapper 处坍缩成 HL 语义。
 */

import type { TrailingRetracementUnit } from "./trailingStop";

export type OrderSide = "buy" | "sell";

/**
 * 订单类型 tab：限价 / 市价 + 4 个独立条件单（止损/止盈 × 限价/市价，→HL `order` trigger 子类型）
 * + Scale / TWAP / Trailing Stop。全部已接写路径（条件单见 CONTEXT「条件单（Conditional Order）」
 * 词条，Trailing Stop 见「Trailing Stop（追踪止损）」词条）。
 */
export type OrderTypeTab =
  | "limit"
  | "market"
  | "stopLimit"
  | "stopMarket"
  | "takeLimit"
  | "takeMarket"
  | "scale"
  | "twap"
  | "trailingStop"
  | "chase";

/** 数量输入口径：base coin 数量 / USDC 名义价值 / USDC 保证金。 */
export type OrderBasis = "size" | "value" | "margin";

/** HL 限价单的单一 TIF 轴；ALO 即 add-liquidity-only / post-only。 */
export type TifSelection = "Gtc" | "Ioc" | "Alo";

/** TP/SL gain/loss 输入口径：ROE 百分比 / 绝对 USD PnL（HL 下单区止盈止损那对换算单位）。 */
export type TpslAmountUnit = "%" | "$";

/** TP/SL 当前以哪一侧输入作为提交时的事实源。 */
export type TpslInputSource = "trigger" | "amount";

/**
 * TP/SL 草稿 —— 触发价 + 配套 gain/loss（与触发价双向换算，见 `TpslCalculator`）。
 * gain/loss 也入草稿（非纯派生）：本表单 side 在提交点才定（买卖即提交），换算按 draft.side
 * 默认方向走，两侧各存一份手填/算出值，编辑任一侧由 calculator 回填另一侧。
 */
export interface TpslDraft {
  readonly enabled: boolean;
  readonly tpTriggerPrice: string;
  readonly slTriggerPrice: string;
  /** 止盈预期收益（按 amountUnit 解释：ROE% 或 USD）。 */
  readonly tpGain: string;
  /** 止损预期亏损（按 amountUnit 解释：ROE% 或 USD；展示为正数）。 */
  readonly slLoss: string;
  /** Gain/Loss 共用的输入与展示口径。 */
  readonly amountUnit: TpslAmountUnit;
  /** 兼容旧草稿：缺省按触发价作为事实源。 */
  readonly tpInputSource?: TpslInputSource;
  readonly slInputSource?: TpslInputSource;
}

export interface OrderDraft {
  readonly side: OrderSide;
  readonly tab: OrderTypeTab;
  readonly orderBasis: OrderBasis;
  /** basis=size 时的 base coin 数量（串型，NaN-prone）。 */
  readonly sizeInput: string;
  /** basis=value 时的 USDC 名义价值。 */
  readonly valueInput: string;
  /** basis=margin 时的 USDC 保证金。 */
  readonly marginInput: string;
  /** 限价（limit / stopLimit）。 */
  readonly price: string;
  /** 触发价（stopLimit / stopMarket）。 */
  readonly triggerPrice: string;
  readonly tif: TifSelection;
  readonly reduceOnly: boolean;
  readonly tpsl: TpslDraft;
  /** TWAP 运行时长「天」格（仅 tab=twap；串型，NaN-prone）。 */
  readonly twapRunningDays: string;
  /** TWAP 运行时长「小时」格（仅 tab=twap；串型，NaN-prone）。 */
  readonly twapRunningHours: string;
  /** TWAP 运行时长「分钟」格。 */
  readonly twapRunningMinutes: string;
  /** TWAP 子单时间随机化 → HL `twapOrder` 的 `t`（提交时由 OrderSubmission 坍缩进 intent）。 */
  readonly twapRandomize: boolean;
  /** TWAP Advanced Settings 开关；关闭时提交层隔离全部隐藏价格。 */
  readonly twapAdvancedEnabled: boolean;
  /** TWAP 激活价（与条件单 triggerPrice 语义不同）。 */
  readonly twapTriggerPrice: string;
  /** Buy TWAP 的最高执行价。 */
  readonly twapMaxPrice: string;
  /** Sell TWAP 的最低执行价。 */
  readonly twapMinPrice: string;
  /** Scale 区间起价（仅 tab=scale；串型，NaN-prone）。 */
  readonly scaleStartPrice: string;
  /** Scale 区间止价。 */
  readonly scaleEndPrice: string;
  /** Scale 子单数 N（串型整数）。 */
  readonly scaleTotalOrders: string;
  /** Scale Size Skew（末/首大小比，串型，默认 "1"）。 */
  readonly scaleSizeSkew: string;
  /** Trailing Stop 回撤数值（仅 tab=trailingStop；按 `trailingRetracementUnit` 解释，串型，NaN-prone）。 */
  readonly trailingRetracement: string;
  /** Trailing Stop 回撤单位：`%` / `USDC`（→HL wire 的 `retracement.pct` / `.px` 两支）。 */
  readonly trailingRetracementUnit: TrailingRetracementUnit;
  /** Trailing Stop 激活价开关（官方是 checkbox；关闭时 wire 的 `activationPx` 为 null）。 */
  readonly trailingActivationEnabled: boolean;
  /** Trailing Stop 激活价（仅在开关打开时有意义）。 */
  readonly trailingActivationPrice: string;
}
