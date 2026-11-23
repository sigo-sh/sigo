import type { ChaseStartBlocker, Issue } from "@sigla/trading-kernel";

/** 下单票不可提交的原因词汇（优先级 context 私有，壳只把它译成文案）。 */
export type OrderDraftBlocker =
  | "unsupportedTab"
  | "missingSize"
  | "invalidSizeLot"
  | "missingPrice"
  | "invalidPrice"
  | "postOnlyCrossesAsk"
  | "postOnlyCrossesBid"
  | "missingTrigger"
  | "invalidTrigger"
  | "invalidTriggerDirection"
  | "invalidTwapDuration"
  | "invalidTwapTrigger"
  | "invalidTwapPriceBound"
  | "belowTwapMinNotional"
  | "invalidScaleRange"
  | "invalidScaleOrders"
  | "invalidScaleSizeSkew"
  | "belowScaleMinNotional"
  | "missingTrailingRetracement"
  | "invalidTrailingRetracement"
  | "missingTrailingActivationPrice"
  | "invalidTrailingActivationPrice"
  | "missingMid"
  | "tradingModeNotReady"
  | "missingAttachedTpsl"
  | "invalidAttachedTp"
  | "invalidAttachedSl"
  | "attachedTpslSizeTooSmall"
  | "attachedTpslReduceOnly"
  | "attachedTpslUnsupportedTab"
  | ChaseStartBlocker
  /** 普通 Market / Limit 的解析数量超过 HL 当前方向权威最大可下量，且超过「可用额 × 杠杆」可开量。 */
  | "insufficientMargin"
  /**
   * 普通 Market / Limit 的解析数量超过 HL 服务端最大可下量、但保证金够——被当前杠杆下的
   * margin tier 名义额上限封住，降杠杆才能开更大仓位（SIGLA-724）。
   */
  | "exceedsMaxPosition"
  /** reduce-only 填了超过可减量的数量（含勾了 reduce-only 但无仓）——官方同拦（SIGLA-65）。 */
  | "reduceOnlyTooLarge"
  /** 该写目标上一次提交结果不明、尚未核实（ADR-0204 未决写尝试）：永不原样重发。 */
  | "unresolvedAttempt";

/** 下单票可聚焦的输入格（Scale 起止价、TWAP 上下限各自独立）；表单级问题落 `"form"`。 */
export type OrderDraftIssueField =
  | "triggerPrice"
  | "price"
  | "scaleStartPrice"
  | "scaleEndPrice"
  | "scaleOrders"
  | "scaleSizeSkew"
  | "chaseDistance"
  | "trailingRetracement"
  | "size"
  | "trailingActivationPrice"
  | "twapDuration"
  | "twapTriggerPrice"
  | "twapMaxPrice"
  | "twapMinPrice"
  | "attachedTpsl"
  /** 随单止盈 / 止损腿各自的非法反馈（腿无关的问题仍落 `attachedTpsl` 区块级）。 */
  | "attachedTp"
  | "attachedSl";

/** 条件单错方向时，壳可直接翻译的结构化修正要求（经 `params.requirement` 发布）。 */
export type TriggerDirectionRequirement =
  "stopBuyAboveMark" | "stopSellBelowMark" | "takeBuyBelowMark" | "takeSellAboveMark";

/**
 * 随单 TP/SL 腿触发价站错边时，壳可直接翻译的结构化修正要求（经 `params.requirement` 发布）。
 * 参照价 = 入场价（Limit 为限价、Market 为 mid）；Gain / Loss = 0 换算后触发价等于入场价，同判错向。
 */
export type AttachedTpslDirectionRequirement =
  "tpBuyAboveEntry" | "tpSellBelowEntry" | "slBuyBelowEntry" | "slSellAboveEntry";

/** 可直达的补救入口：超当前杠杆档位上限 → 调杠杆。 */
export type OrderDraftRemedy = "adjustLeverage";

export type OrderDraftIssue = Issue<OrderDraftBlocker, OrderDraftIssueField>;
