import BigNumber from "bignumber.js";

import { safeBN } from "@sigla/shared-kernel";
import {
  presentSideVerdict,
  type FooterCell,
  type SidePresentation,
  type SideVerdict,
  type SubmitAttempt,
} from "@sigla/trading-kernel";

import { outcomePotentialReturn } from "../../domain/calculators/outcomeCardCalculators";
import {
  outcomeOrderFeeRates,
  type OutcomeOrderFeeRates,
} from "../../domain/calculators/outcomeOrderFeeRates";
import {
  assessOutcomeOrderDraft,
  OUTCOME_MARKET_SLIPPAGE_BPS,
  outcomeMaxOrderSize,
  resolveOutcomeMarketPrice,
  resolveOutcomeOrderSize,
  type AssessOutcomeOrderContext,
  type OutcomeOrderAssessment,
  type OutcomeOrderDraft,
  type OutcomeOrderIssueField,
  type OutcomePlaceOrderVars,
} from "./OutcomeOrderAssessment";
import {
  OUTCOME_ORDER_ISSUE_RULES,
  OUTCOME_ORDER_REASON_PRIORITY,
  type OutcomePlaceOrderBlocker,
} from "./ticket/outcomeOrderIssueRules";
import { emptyRequiredOutcomeOrderFields } from "./ticket/requiredOutcomeOrderFields";

export type { OutcomePlaceOrderBlocker } from "./ticket/outcomeOrderIssueRules";

type OrderSide = OutcomeOrderDraft["side"];

/** footer 每格值状态（ADR-0107 Addendum B4）；壳只按 `kind` 分支做格式化。 */
export interface OutcomeOrderTicketFooter {
  /** 折算 + lot 截断后实际下单的 share；无有效 size → null。 */
  readonly effectiveSize: string | null;
  /** 订单价值（quoteToken）；数量或价格无效时 `unknown`。 */
  readonly orderValue: FooterCell<string>;
  /** 实际提交价（市价为含滑点的 IOC 限价上/下限）；订单价值 = 数量 × 此价。 */
  readonly executionPrice: FooterCell<string>;
  /** 若所选 side 获胜的派付（quoteToken，每 share 结算 1）；无有效 size 时 `unknown`。 */
  readonly payoutIfWin: FooterCell<string>;
  /** 获胜回报率 = 1 / 成交参考价 − 1（限价 = 所填价，市价 = mid）；无派付或参考价无效时 `unknown`。 */
  readonly potentialReturn: FooterCell<BigNumber>;
}

/** Outcome 暂无确认页（直接提交），泛型 `confirmation` 位恒为 null。 */
export type OutcomeSideVerdict = SideVerdict<
  OutcomePlaceOrderBlocker,
  OutcomeOrderIssueField,
  OutcomeOrderTicketFooter,
  never,
  OutcomePlaceOrderVars
>;

export type OutcomeSubmitAttempt = SubmitAttempt<OutcomePlaceOrderBlocker, OutcomeOrderIssueField>;

type OutcomeSidePresentation = SidePresentation<OutcomePlaceOrderBlocker, OutcomeOrderIssueField>;

export interface OutcomeOrderTicketFields extends OutcomeOrderDraft {
  readonly size: string;
  readonly sizeRatio: number;
  readonly mid: string | undefined;
  readonly availableQuote: BigNumber;
  readonly availableShares: BigNumber;
  /** 本单实际适用费率（买入恒 0；卖出 = HL 现货费率 + builder fee，`outcomeOrderFeeRates`）。 */
  readonly feeRates: OutcomeOrderFeeRates;
}

export interface ResolveOutcomeOrderTicketInput extends AssessOutcomeOrderContext {
  readonly draft: OutcomeOrderDraft;
  /** 每侧的提交尝试位（ADR-0107 Addendum B2）：决定空必填类问题是否亮出；缺省视为未尝试。 */
  readonly attempted?: Readonly<Record<OrderSide, boolean>>;
  /** 写口（签名者 / repository）是否就绪；缺省视为就绪。 */
  readonly writerReady?: boolean;
  /**
   * 该侧写目标（结果 × Yes/No × 方向）上有未决写尝试（ADR-0204 决策 3）：裁决锁成
   * `unresolvedAttempt`，压过其他原因（含写口未就绪）、按钮仍可点（点击即提示去核实）。缺省 = 不锁。
   */
  readonly unresolved?: Readonly<Record<OrderSide, boolean>>;
  /** HL 现货费率（`userFees.spotTakerRate`/`spotMakerRate`）；未到即缺省。 */
  readonly feeRates?: OutcomeOrderFeeRates;
}

export interface ResolvedOutcomeOrderTicket {
  readonly fields: OutcomeOrderTicketFields;
  readonly buy: OutcomeSideVerdict;
  readonly sell: OutcomeSideVerdict;
  /** 对不可提交草稿的一次尝试该聚焦哪格、亮哪条（写动作私有，壳从 `run()` 结果拿）。 */
  readonly attempts: Readonly<Record<OrderSide, OutcomeSubmitAttempt | null>>;
}

const UNKNOWN = { kind: "unknown" } as const;

function cell<T>(value: T | null | undefined): FooterCell<T> {
  return value === null || value === undefined ? UNKNOWN : { kind: "value", value };
}

function footerFromAssessment(
  assessment: OutcomeOrderAssessment,
  referencePrice: BigNumber,
): OutcomeOrderTicketFooter {
  return {
    effectiveSize: assessment.effectiveSize,
    orderValue: cell(assessment.orderValue),
    executionPrice: cell(assessment.executionPrice),
    payoutIfWin: cell(assessment.payoutIfWin),
    potentialReturn: cell(
      assessment.payoutIfWin === null ? undefined : outcomePotentialReturn(referencePrice),
    ),
  };
}

function referencePrice(draft: OutcomeOrderDraft, context: AssessOutcomeOrderContext): BigNumber {
  return safeBN(draft.orderType === "limit" ? draft.price : (context.mid ?? ""));
}

function maxSizeForSide(
  side: OutcomeOrderDraft["side"],
  input: ResolveOutcomeOrderTicketInput,
): BigNumber {
  return outcomeMaxOrderSize(side, sizingPrice({ ...input.draft, side }, input), input);
}

/** 容量 / 比例与提交共用滑点边界；获胜回报率仍按参考 mid 展示。 */
function sizingPrice(draft: OutcomeOrderDraft, context: AssessOutcomeOrderContext): BigNumber {
  if (draft.orderType === "limit" || !context.mid) return referencePrice(draft, context);
  return safeBN(
    resolveOutcomeMarketPrice(context.market, context.mid, draft.side, OUTCOME_MARKET_SLIPPAGE_BPS),
  );
}

function resolveSizeRatio(draft: OutcomeOrderDraft, context: AssessOutcomeOrderContext): number {
  const size = safeBN(resolveOutcomeOrderSize(draft, context));
  const denominator = draft.side === "sell" ? context.availableShares : context.availableQuote;
  if (!size.isFinite() || size.lte(0) || !denominator.isFinite() || denominator.lte(0)) return 0;
  const numerator = draft.side === "sell" ? size : size.multipliedBy(sizingPrice(draft, context));
  if (!numerator.isFinite()) return 0;
  return BigNumber.max(0, BigNumber.min(100, numerator.div(denominator).times(100)))
    .decimalPlaces(2, BigNumber.ROUND_FLOOR)
    .toNumber();
}

function toVerdict(
  presentation: OutcomeSidePresentation,
  vars: OutcomePlaceOrderVars | null,
  footer: OutcomeOrderTicketFooter,
  maxSize: BigNumber,
): OutcomeSideVerdict {
  const common = {
    feedback: presentation.feedback,
    formFeedback: presentation.formFeedback,
    footer,
    confirmation: null,
    maxSize,
  };
  if (presentation.reason === null) {
    if (vars === null) throw new Error("Submittable outcome order assessment must provide vars");
    return { ...common, canSubmit: true, button: "ready", reason: null, vars };
  }
  return { ...common, canSubmit: false, button: presentation.button, reason: presentation.reason };
}

/**
 * 写口未就绪是装配态不是草稿问题：压过草稿成为主原因并置灰，但不进反馈面——
 * 草稿自身的字段反馈照旧（尝试位置过也不会把它亮成表单错误）。
 */
function writerNotReady(presentation: OutcomeSidePresentation): OutcomeSidePresentation {
  const issue = { code: "writerNotReady" as const, field: "form" as const };
  return {
    button: "unavailable",
    reason: issue,
    feedback: presentation.feedback,
    formFeedback: presentation.formFeedback,
    attempt: { issue, focus: "form" },
  };
}

/**
 * 未决写尝试（ADR-0204 决策 3）压过一切原因（含置灰类与写口未就绪）：结果没弄清前改输入也不该能
 * 重提；按钮仍可点，一次尝试只提示去核实、不抢聚焦。草稿自身的字段 / 表单反馈照旧。
 */
function unresolvedAttempt(presentation: OutcomeSidePresentation): OutcomeSidePresentation {
  const issue = { code: "unresolvedAttempt" as const, field: "form" as const };
  return {
    button: "attemptable",
    reason: issue,
    feedback: presentation.feedback,
    formFeedback: presentation.formFeedback,
    attempt: { issue, focus: "form" },
  };
}

function byReasonPriority(blockers: OutcomeOrderAssessment["blockers"]) {
  return [...blockers]
    .sort(
      (left, right) => OUTCOME_ORDER_REASON_PRIORITY[left] - OUTCOME_ORDER_REASON_PRIORITY[right],
    )
    .map((code) => ({ code }));
}

function resolveSide(side: OrderSide, input: ResolveOutcomeOrderTicketInput) {
  const draft = { ...input.draft, side };
  const assessment = assessOutcomeOrderDraft(draft, input);
  const draftPresentation = presentSideVerdict({
    raised: byReasonPriority(assessment.blockers),
    rules: OUTCOME_ORDER_ISSUE_RULES,
    attempted: input.attempted?.[side] ?? false,
    emptyRequired: emptyRequiredOutcomeOrderFields(draft),
  });
  const presentation =
    input.unresolved?.[side] === true
      ? unresolvedAttempt(draftPresentation)
      : input.writerReady === false
        ? writerNotReady(draftPresentation)
        : draftPresentation;
  const footer = footerFromAssessment(assessment, referencePrice(draft, input));
  return {
    verdict: toVerdict(presentation, assessment.vars, footer, maxSizeForSide(side, input)),
    attempt: presentation.attempt,
  };
}

export function resolveOutcomeOrderTicket(
  input: ResolveOutcomeOrderTicketInput,
): ResolvedOutcomeOrderTicket {
  const buy = resolveSide("buy", input);
  const sell = resolveSide("sell", input);
  return {
    fields: {
      ...input.draft,
      size: resolveOutcomeOrderSize(input.draft, input),
      sizeRatio: resolveSizeRatio(input.draft, input),
      mid: input.mid,
      availableQuote: input.availableQuote,
      availableShares: input.availableShares,
      feeRates: outcomeOrderFeeRates(input.feeRates, { side: input.draft.side }),
    },
    buy: buy.verdict,
    sell: sell.verdict,
    attempts: { buy: buy.attempt, sell: sell.attempt },
  };
}
