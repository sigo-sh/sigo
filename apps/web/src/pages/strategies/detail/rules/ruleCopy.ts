// 规则视图与编辑页的文案（SIG-210）：组名、规则名、比较方式、动作种类、仓位写法、开仓方式、问题的人话。context 只给枚举、ID 与原始数值
// 文本（`view.types.ts` 头注），这里按枚举翻译。数值是十进制文本，原样展示（不进 Number）。观察点的文案在 `observationCopy.ts`。
import type { I18n, MessageDescriptor } from "@lingui/core";
import { msg, ph } from "@lingui/core/macro";

import type {
  Comparison,
  EntryExitActionKind,
  EntryType,
  ExitManagementActionKind,
  NumberField,
  RuleGroup,
  RuleIssue,
  RuleItemView,
  SizeKind,
} from "@sigla/strategy";

const COMPARISONS: Record<Comparison, MessageDescriptor> = {
  gt: msg`is above`,
  gte: msg`is at least`,
  lt: msg`is below`,
  lte: msg`is at most`,
  eq: msg`equals`,
  neq: msg`isn’t`,
  crossAbove: msg`crosses above`,
  crossBelow: msg`crosses below`,
  isTrue: msg`is true`,
};

const ACTION_KINDS: Record<EntryExitActionKind | ExitManagementActionKind, MessageDescriptor> = {
  open: msg`Open a position`,
  add: msg`Add to position`,
  reduce: msg`Reduce position`,
  close: msg({ message: "Close position", context: "strategy-action" }),
  skip: msg`Skip`,
  notify: msg`Notify only`,
  moveStop: msg`Move stop`,
  moveTakeProfit: msg`Move take profit`,
};

const SIZE_KINDS: Record<SizeKind, MessageDescriptor> = {
  percent_of_equity: msg`% equity`,
  cash: msg`USDC`,
  fixed: msg`Amount`,
  risk: msg`Risk`,
};

const ENTRY_TYPES: Record<EntryType, MessageDescriptor> = {
  market: msg`Market`,
  limit: msg`Limit`,
  stop: msg`Breakout`,
  stopLimit: msg`Breakout limit`,
};

export function groupName(i18n: I18n, group: RuleGroup): string {
  return group === "entryExit" ? i18n._(msg`Entry & exit rules`) : i18n._(msg`Stop & target rules`);
}

/** 规则名：没起名的按组内位置叫「Rule N」。 */
export function ruleName(i18n: I18n, rule: Pick<RuleItemView, "name" | "index">): string {
  if (rule.name !== null) return rule.name;
  const number = rule.index + 1;
  return i18n._(msg({ message: `Rule ${ph({ number })}` }));
}

export function comparisonName(i18n: I18n, comparison: Comparison): string {
  return i18n._(COMPARISONS[comparison]);
}

export function actionKindName(
  i18n: I18n,
  kind: EntryExitActionKind | ExitManagementActionKind,
): string {
  return i18n._(ACTION_KINDS[kind]);
}

export function sizeKindName(i18n: I18n, kind: SizeKind): string {
  return i18n._(SIZE_KINDS[kind]);
}

export function entryTypeName(i18n: I18n, type: EntryType): string {
  return i18n._(ENTRY_TYPES[type]);
}

/** 数值的展示文本：绑着参数取参数默认值；空的给占位「—」（校验会报出来）。 */
export function numberText(field: NumberField | null): string {
  if (field === null) return "—";
  return field.text === "" ? "—" : field.text;
}

/** 一条问题的人话：常见的按问题码给文案，其余用校验器的英文兜底。 */
export function issueText(i18n: I18n, issue: Pick<RuleIssue, "code" | "message">): string {
  switch (issue.code) {
    case "missing_value":
      return i18n._(msg`Enter a number`);
    case "invalid_number":
      return i18n._(msg`Enter a valid number`);
    case "missing_action":
      return i18n._(msg`Choose an action`);
    case "empty_condition":
      return i18n._(msg`Add at least one condition`);
    case "unknown_entry":
      return i18n._(msg`Pick a position that an open action in this strategy creates`);
    case "no_enabled_rules":
      return i18n._(msg`Turn on at least one entry & exit rule`);
    case "risk_requires_stop_loss":
      return i18n._(msg`Sizing by risk needs a stop loss`);
    case "take_profit_tier_total":
      return i18n._(msg`Take profit steps can close at most 100% in total`);
    case "incompatible_stop_reference":
      return i18n._(msg`A stop from the signal close only works with market entries`);
    case "tiered_take_profit_not_adjustable":
      return i18n._(msg`Take profit in steps can’t be moved by a rule`);
    case "empty_exit":
      return i18n._(msg`Turn on at least one exit order`);
    case "unknown_observation":
      return i18n._(msg`This observation no longer exists`);
    default:
      return issue.message;
  }
}
