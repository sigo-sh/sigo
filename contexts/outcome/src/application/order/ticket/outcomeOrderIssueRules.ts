/**
 * Outcome 下单问题元数据表（ADR-0107 Addendum B2 / B3）：每个问题 code 落哪格、是否等提交尝试后再亮、
 * 是否让按钮不可用。`Record` 穷举——新增 code 不补表即编译失败。
 *
 * `unavailable` 只给点了也不会有任何有意义反馈的：行情未就绪、写口未就绪。空数量 / 空价 / 余额不足 /
 * 低于最小名义价值一律可尝试——点击聚焦 + 亮主原因。平仓动作的 `nothingToClose` 不属于下单面。
 */
import type { IssueRule } from "@sigla/trading-kernel";

import type { OutcomeOrderBlocker, OutcomeOrderIssueField } from "../OutcomeOrderAssessment";

/**
 * 下单票的全部问题词汇：草稿裁决 + 写口未就绪（签名者 / repository 未装配）+ 未决写尝试（该票据上一次
 * 提交结果不明、尚未核实，ADR-0204：永不原样重发）。
 */
export type OutcomePlaceOrderBlocker = OutcomeOrderBlocker | "writerNotReady" | "unresolvedAttempt";

type Rule = IssueRule<OutcomeOrderIssueField>;

/** 非空非法输入：立刻反馈，按钮可尝试。 */
const revealedNow = (field: OutcomeOrderIssueField): Rule => ({
  field,
  revealOnAttempt: false,
  disposition: "attemptable",
});
/** 空必填：提交尝试后才亮，按钮可尝试。 */
const revealedOnAttempt = (field: OutcomeOrderIssueField): Rule => ({
  field,
  revealOnAttempt: true,
  disposition: "attemptable",
});
/** 点了也毫无意义：按钮不可用。 */
const unavailable: Rule = { field: "form", revealOnAttempt: false, disposition: "unavailable" };

export const OUTCOME_ORDER_ISSUE_RULES: Readonly<Record<OutcomePlaceOrderBlocker, Rule>> = {
  // 写口未就绪不经元数据门控：由裁决在草稿呈现之外覆写为主原因（置灰），不进反馈面。
  writerNotReady: unavailable,
  // 未决写尝试（ADR-0204）同样不经元数据门控：裁决直接覆写为主原因（可尝试，点击提示去核实）。
  unresolvedAttempt: { field: "form", revealOnAttempt: false, disposition: "attemptable" },
  missingMid: unavailable,
  missingSize: revealedOnAttempt("size"),
  invalidSizeLot: revealedNow("size"),
  missingPrice: revealedOnAttempt("price"),
  invalidPrice: revealedNow("price"),
  insufficientBalance: revealedNow("size"),
  belowMinNotional: revealedNow("size"),
};

/**
 * 主原因优先级（吸收 web 两处下单面原各自排的按钮文案顺序）：空必填按视觉顺序在前，其次填了但非法，
 * 再其次跨字段的余额 / 最小名义价值（数小者优先；`Record` 穷举，新增 code 不排位即编译失败）。
 * `unavailable` 的问题由 shared-kernel 机制恒压过这张表。
 */
export const OUTCOME_ORDER_REASON_PRIORITY: Readonly<Record<OutcomeOrderBlocker, number>> = {
  missingSize: 0,
  missingPrice: 1,
  invalidSizeLot: 2,
  invalidPrice: 3,
  insufficientBalance: 4,
  belowMinNotional: 5,
  missingMid: 6,
};
