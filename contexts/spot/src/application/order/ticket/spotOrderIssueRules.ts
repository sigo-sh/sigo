/**
 * 现货下单问题元数据表（ADR-0107 Addendum B2 / B3）：每个问题 code 落哪格、是否等提交尝试后再亮、
 * 是否让按钮不可用。落在空必填框上的非法问题（如空起始价的 invalidScaleRange）同样等尝试后再亮——
 * 那由 shared-kernel 按「空必填字段」统一门控，不靠逐行声明。`Record` 穷举——新增 code 不补表即编译失败。
 *
 * `unavailable` 只给点了也不会有任何有意义反馈的：行情未就绪、写口未就绪。没有输入框的 chase
 * 限额 / 同侧重复照样可尝试，以表单级反馈呈现。
 */
import type { ChaseStartBlocker, IssueRule } from "@sigla/trading-kernel";

import type { SpotOrderBlocker, SpotOrderIssueField } from "../SpotOrderAssessment";

/**
 * 现货下单票的全部问题词汇：草稿裁决 + chase 启动 + 写口未就绪（签名者 / repo / chase runner 未装配）
 * + 未决写尝试（该票据上一次提交结果不明、尚未核实，ADR-0204：永不原样重发）。
 */
export type SpotOrderTicketBlocker =
  SpotOrderBlocker | ChaseStartBlocker | "writerNotReady" | "unresolvedAttempt";

type Rule = IssueRule<SpotOrderIssueField>;

/** 非空非法输入：立刻反馈，按钮可尝试。 */
const revealedNow = (field: SpotOrderIssueField | "form"): Rule => ({
  field,
  revealOnAttempt: false,
  disposition: "attemptable",
});
/** 空必填：提交尝试后才亮，按钮可尝试。 */
const revealedOnAttempt = (field: SpotOrderIssueField | "form"): Rule => ({
  field,
  revealOnAttempt: true,
  disposition: "attemptable",
});
/** 点了也毫无意义：按钮不可用。 */
const unavailable: Rule = { field: "form", revealOnAttempt: false, disposition: "unavailable" };

export const SPOT_ORDER_ISSUE_RULES: Readonly<Record<SpotOrderTicketBlocker, Rule>> = {
  // 写口未就绪不经元数据门控：由裁决在草稿呈现之外覆写为主原因（置灰），不进反馈面。
  writerNotReady: unavailable,
  // 未决写尝试（ADR-0204）同样不经元数据门控：裁决直接覆写为主原因（可尝试，点击提示去核实）。
  unresolvedAttempt: revealedNow("form"),
  missingMid: unavailable,
  missingSize: revealedOnAttempt("size"),
  invalidSizeLot: revealedNow("size"),
  missingPrice: revealedOnAttempt("price"),
  invalidPrice: revealedNow("price"),
  postOnlyCrossesAsk: revealedNow("price"),
  postOnlyCrossesBid: revealedNow("price"),
  insufficientBalance: revealedNow("size"),
  belowMinNotional: revealedNow("size"),
  // 起止价哪一端非法由裁决覆写字段。
  invalidScaleRange: revealedNow("scaleStartPrice"),
  invalidScaleOrders: revealedNow("scaleOrders"),
  invalidScaleSizeSkew: revealedNow("scaleSizeSkew"),
  belowScaleMinNotional: revealedNow("form"),
  // 官方输入期静默、点 Place Order 才 toast（SIGLA-1131）。
  belowTwapMinNotional: revealedOnAttempt("form"),
  missingTwapDuration: revealedOnAttempt("twapDuration"),
  invalidTwapDuration: revealedNow("twapDuration"),
  invalidTwapTrigger: revealedNow("twapTriggerPrice"),
  // 上下限随方向落 twapMaxPrice / twapMinPrice，裁决时按 side 覆写字段。
  invalidTwapPriceBound: revealedNow("twapMaxPrice"),
  chaseActiveLimit: revealedNow("form"),
  chaseDuplicateSide: revealedNow("form"),
  chaseDistanceExceeded: revealedNow("chaseDistance"),
  invalidChaseDistance: revealedNow("chaseDistance"),
};
