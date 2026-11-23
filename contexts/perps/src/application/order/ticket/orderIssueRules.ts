/**
 * 永续下单问题元数据表（ADR-0107 Addendum B2 / B3）：每个 blocker 落哪格、是否等提交尝试后再亮、
 * 是否让按钮不可用、有无直达补救。`Record` 穷举——新增 blocker 不补表即编译失败。
 *
 * `unavailable` 只给点了也不会有任何有意义反馈的：tab 不支持、行情未就绪。没有输入框的 chase
 * 限额 / 同侧重复照样可尝试，以表单级反馈呈现。
 */
import type { IssueRule } from "@sigla/trading-kernel";

import type {
  OrderDraftBlocker,
  OrderDraftIssueField,
  OrderDraftRemedy,
} from "../../../domain/value-objects/orderIssue";

/** 通用元数据之外，永续另记该问题是否让预估值失去语义（预览进空态；收口归 SIGLA-964）。 */
type Rule = IssueRule<OrderDraftIssueField> & {
  readonly remedy?: OrderDraftRemedy;
  readonly blocksPreview: boolean;
};

/** 非空非法输入：立刻反馈，按钮可尝试。 */
const revealedNow = (field: OrderDraftIssueField | "form", blocksPreview = false): Rule => ({
  field,
  revealOnAttempt: false,
  disposition: "attemptable",
  blocksPreview,
});
/** 空必填：提交尝试后才亮，按钮可尝试。 */
const revealedOnAttempt = (field: OrderDraftIssueField | "form", blocksPreview = false): Rule => ({
  field,
  revealOnAttempt: true,
  disposition: "attemptable",
  blocksPreview,
});
/** 点了也毫无意义：按钮不可用。 */
const unavailable: Rule = {
  field: "form",
  revealOnAttempt: false,
  disposition: "unavailable",
  blocksPreview: true,
};

export const PERPS_ORDER_ISSUE_RULES: Readonly<Record<OrderDraftBlocker, Rule>> = {
  unsupportedTab: unavailable,
  missingMid: unavailable,
  tradingModeNotReady: { ...unavailable, revealOnAttempt: true },
  missingSize: revealedOnAttempt("size", true),
  invalidSizeLot: revealedNow("size", true),
  missingPrice: revealedOnAttempt("price", true),
  invalidPrice: revealedNow("price", true),
  postOnlyCrossesAsk: revealedNow("price"),
  postOnlyCrossesBid: revealedNow("price"),
  // footer 不读 trigger（条件市价锚 mark、条件限价锚 limit，SIGLA-1117），trigger 空 / 非法不挡预览。
  missingTrigger: revealedOnAttempt("triggerPrice"),
  invalidTrigger: revealedNow("triggerPrice"),
  invalidTriggerDirection: revealedNow("triggerPrice"),
  invalidTwapDuration: revealedNow("twapDuration", true),
  // 官方输入期静默、点 Place Order 才 toast，故等提交尝试再亮（SIGLA-1131）。
  belowTwapMinNotional: revealedOnAttempt("form"),
  invalidTwapTrigger: revealedNow("twapTriggerPrice"),
  // 上下限随方向落 twapMaxPrice / twapMinPrice，裁决时按 side 覆写字段。边界跟随实时 mark，输入中间态会闪，
  // 故等提交尝试再亮（刻意偏离官方：官方不预校验，SIGLA-1134）。
  invalidTwapPriceBound: revealedOnAttempt("twapMaxPrice"),
  // 起止价哪一端非法由裁决覆写字段。
  invalidScaleRange: revealedNow("scaleStartPrice", true),
  invalidScaleOrders: revealedNow("scaleOrders", true),
  invalidScaleSizeSkew: revealedNow("scaleSizeSkew", true),
  belowScaleMinNotional: revealedNow("form"),
  missingTrailingRetracement: revealedOnAttempt("trailingRetracement"),
  invalidTrailingRetracement: revealedNow("trailingRetracement"),
  missingTrailingActivationPrice: revealedOnAttempt("trailingActivationPrice"),
  invalidTrailingActivationPrice: revealedNow("trailingActivationPrice"),
  missingAttachedTpsl: revealedOnAttempt("attachedTpsl"),
  invalidAttachedTp: revealedNow("attachedTp"),
  invalidAttachedSl: revealedNow("attachedSl"),
  attachedTpslSizeTooSmall: revealedNow("attachedTpsl"),
  attachedTpslReduceOnly: revealedNow("attachedTpsl"),
  attachedTpslUnsupportedTab: revealedNow("attachedTpsl"),
  chaseActiveLimit: revealedNow("form"),
  chaseDuplicateSide: revealedNow("form"),
  chaseDistanceExceeded: revealedNow("chaseDistance"),
  invalidChaseDistance: revealedNow("chaseDistance"),
  insufficientMargin: revealedNow("size"),
  exceedsMaxPosition: { ...revealedNow("size"), remedy: "adjustLeverage" },
  reduceOnlyTooLarge: revealedNow("size"),
  // 上一次提交结果不明（ADR-0204）：表单级、立刻亮、可尝试（点击提示去核实），不挡预览。
  unresolvedAttempt: revealedNow("form"),
};
