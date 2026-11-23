/**
 * 规则编辑器的状态与 reducer（SIG-210 / SIG-212，两壳共用，经 `/shell`）：草稿 + 基线 + 服务端退回的问题。每个编辑是一个纯
 * 函数 `(state, action) → state`；两壳只派发动作、读 `ruleEditorView` 的投影，不自己改定义。
 */
import type {
  StructuredStrategyDefinition,
  StructuredStrategyIssue,
} from "../../../domain/structured/definition";
import type { ParamValues } from "../../../domain/value-objects/runConfig";
import { applyActionEdit, type ActionEdit } from "./actionEdits";
import { applyConditionEdit, type ConditionEdit } from "./conditionEdits";
import { draftOf, numberText, type RuleDraft } from "./draft";
import { withoutNewOrphans } from "./references";
import { applyRuleEdit, type RuleEdit } from "./ruleEdits";
import { applyValueEdit, type ValueEdit } from "./valueEdits";

export interface RuleEditorState {
  /** 起草时的草稿：`dirty` 与「放弃修改」以它为准。 */
  readonly baseline: RuleDraft;
  readonly draft: RuleDraft;
  /** 保存被服务端以 `INVALID_DEFINITION` 退回的问题；草稿一改就作废（路径可能已对不上）。 */
  readonly serverIssues: readonly StructuredStrategyIssue[];
}

export interface RuleEditorStateOptions {
  /**
   * 按参数标题覆盖默认值（运行配置的 `params`，如最近一次回测用的值）。不传 = 编辑起点是版本自己的默认值，壳默认不传。
   * 传了，编辑起点就是这些值且不算改动；但只要保存，它们就成了新版本的默认值——上次回测的运行参数会随这次保存写进版本。
   */
  readonly paramValues?: ParamValues;
}

/** 从一个结构化版本的定义起草。 */
export function ruleEditorStateOf(
  definition: StructuredStrategyDefinition,
  options: RuleEditorStateOptions = {},
): RuleEditorState {
  const drafted = draftOf(definition);
  const { paramValues } = options;
  const draft: RuleDraft =
    paramValues === undefined
      ? drafted
      : {
          ...drafted,
          parameters: drafted.parameters.map((parameter) => {
            const value = paramValues[parameter.title];
            return typeof value === "number"
              ? { ...parameter, defval: numberText(value) }
              : parameter;
          }),
        };
  return { baseline: draft, draft, serverIssues: [] };
}

export type RuleEditorAction =
  | RuleEdit
  | ConditionEdit
  | ValueEdit
  | ActionEdit
  /** 整份替换草稿：sheet 可以 fork 一份 state 在本地改，Done 时把它的 `draft` 交回来，Cancel 直接丢掉。 */
  | { readonly type: "applyDraft"; readonly draft: RuleDraft }
  /** 放弃全部修改，回到起草时。 */
  | { readonly type: "reset" }
  /** 保存被服务端退回（`readStrategyError(error).definitionIssues`）。 */
  | { readonly type: "serverRejected"; readonly issues: readonly StructuredStrategyIssue[] };

function draftEdit(draft: RuleDraft, action: RuleEditorAction): RuleDraft {
  switch (action.type) {
    case "applyDraft":
      return action.draft;
    case "reset":
    case "serverRejected":
      return draft;
    case "toggleRule":
    case "renameRule":
    case "moveRule":
    case "addRule":
    case "removeRule":
      return applyRuleEdit(draft, action);
    case "setParameter":
    case "removeParameter":
    case "setObservationSetting":
      return applyValueEdit(draft, action);
    case "addCondition":
    case "replaceCondition":
    case "removeCondition":
    case "setJoin":
    case "setNegated":
    case "setComparison":
    case "setBarsAgo":
    case "setThreshold":
      return applyConditionEdit(draft, action);
    default:
      return applyActionEdit(draft, action);
  }
}

/**
 * 编辑后清掉这次变成没人用的观察点与本次会话新建的参数（起草时就有的参数一律留着，见 `withoutNewOrphans`）；草稿一改，
 * 服务端退回的问题作废。没有改动时返回原 state。
 */
export function ruleEditorReducer(
  state: RuleEditorState,
  action: RuleEditorAction,
): RuleEditorState {
  if (action.type === "reset") return { ...state, draft: state.baseline, serverIssues: [] };
  if (action.type === "serverRejected") return { ...state, serverIssues: action.issues };
  const edited = draftEdit(state.draft, action);
  if (edited === state.draft) return state;
  const baselineParameters = new Set(state.baseline.parameters.map(({ id }) => id));
  return {
    ...state,
    draft: withoutNewOrphans(state.draft, edited, baselineParameters),
    serverIssues: [],
  };
}
