/**
 * presentSideVerdict —— 逐侧呈现裁决的跨市场机制（ADR-0107 Addendum B）。
 *
 * 输入「按 context 私有优先级排好的问题 + 每个 code 的元数据表 + 该侧提交尝试位 + 当前 tab 视觉顺序
 * 的空必填字段」，产出按钮态 / 主原因 / 经尝试门控的字段反馈 / 表单级反馈 / 本次尝试该聚焦的字段。
 * 本 module 不含任何市场语义：哪些 code、优先级、必填顺序全部由各 context 的 adapter 提供。
 */
import type { Issue, IssueRule, SideVerdictButton, SubmitAttempt } from "./types";

export type IssueRules<Code extends PropertyKey, Field> = Readonly<Record<Code, IssueRule<Field>>>;

/** context 裁决出的一条问题；`field` 只在同一 code 需落到更细的可聚焦字段时覆写元数据。 */
export interface RaisedIssue<Code, Field> {
  readonly code: Code;
  readonly field?: Field | "form";
  readonly params?: Readonly<Record<string, string>>;
}

export interface PresentSideVerdictInput<Code extends PropertyKey, Field> {
  /** 首条即主原因；空 = 可提交。 */
  readonly raised: ReadonlyArray<RaisedIssue<Code, Field>>;
  readonly rules: IssueRules<Code, Field>;
  readonly attempted: boolean;
  /** 当前 tab 视觉顺序中仍为空的必填字段。 */
  readonly emptyRequired: ReadonlyArray<Field>;
}

export type SidePresentation<Code, Field> =
  | {
      readonly button: "ready";
      readonly reason: null;
      readonly feedback: ReadonlyMap<Field, Issue<Code, Field>>;
      readonly formFeedback: ReadonlyArray<Issue<Code, Field>>;
      readonly attempt: null;
    }
  | {
      readonly button: Exclude<SideVerdictButton, "ready">;
      readonly reason: Issue<Code, Field>;
      readonly feedback: ReadonlyMap<Field, Issue<Code, Field>>;
      readonly formFeedback: ReadonlyArray<Issue<Code, Field>>;
      readonly attempt: SubmitAttempt<Code, Field>;
    };

function toIssue<Code extends PropertyKey, Field>(
  raised: RaisedIssue<Code, Field>,
  rules: IssueRules<Code, Field>,
): Issue<Code, Field> {
  const rule = rules[raised.code];
  return {
    code: raised.code,
    field: raised.field ?? rule.field,
    ...(rule.remedy !== undefined ? { remedy: rule.remedy } : {}),
    ...(raised.params !== undefined ? { params: raised.params } : {}),
  };
}

export function presentSideVerdict<Code extends PropertyKey, Field>(
  input: PresentSideVerdictInput<Code, Field>,
): SidePresentation<Code, Field> {
  const { rules, attempted, emptyRequired } = input;
  const issues = input.raised.map((raised) => toIssue(raised, rules));
  // 按钮不可用时，主原因必须是让它不可用的那条（否则置灰按钮挂着一句「去填数量」）。
  const unavailable = issues.find((issue) => rules[issue.code].disposition === "unavailable");
  const reason = unavailable ?? issues[0];
  if (reason === undefined) {
    return { button: "ready", reason: null, feedback: new Map(), formFeedback: [], attempt: null };
  }

  // 空必填类问题（code 声明 revealOnAttempt，或问题正落在一个空着的必填框上）尝试前不亮红。
  const revealed = (issue: Issue<Code, Field>) =>
    attempted ||
    (!rules[issue.code].revealOnAttempt &&
      (issue.field === "form" || !emptyRequired.includes(issue.field)));
  const feedback = new Map<Field, Issue<Code, Field>>();
  const formFeedback: Issue<Code, Field>[] = [];
  for (const issue of issues) {
    if (!revealed(issue)) continue;
    if (issue.field === "form") formFeedback.push(issue);
    else if (!feedback.has(issue.field)) feedback.set(issue.field, issue);
  }

  const firstEmpty = emptyRequired[0];
  const attempt: SubmitAttempt<Code, Field> =
    firstEmpty === undefined
      ? { focus: reason.field, issue: reason }
      : { focus: firstEmpty, issue: issues.find((issue) => issue.field === firstEmpty) ?? reason };

  return {
    button: unavailable === undefined ? "attemptable" : "unavailable",
    reason,
    feedback,
    formFeedback,
    attempt,
  };
}
