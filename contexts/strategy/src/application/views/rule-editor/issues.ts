/**
 * 规则编辑器的问题（SIG-210 / SIG-212）：草稿自己的检查（数字解析挡 NaN、缺动作、空条件、仓位指向不存在的开仓）+ 整份草稿跑结构化校验
 *（`validateStructuredStrategyCore`，不带自定义观察点代码检查，保存时服务端照样全查），按 `path` / `ruleId` 挂回规则、条件、
 * 动作字段、参数、观察点。服务端 422 `INVALID_DEFINITION` 的问题（`readStrategyError(error).definitionIssues`）走同一映射。
 * `message` 是校验器的英文兜底，壳按 `code` 挑文案。
 */
import type {
  StructuredStrategyDefinition,
  StructuredStrategyIssue,
} from "../../../domain/structured/definition";
import { validateStructuredStrategyCore } from "../../../domain/structured/validateDefinitionCore";
import { actionFieldOf, type ActionField } from "./actionFields";
import { isGroup, type ConditionPath } from "./conditionEdits";
import {
  definitionInputOf,
  isNumericKey,
  parseNumberText,
  pinnedCopiesOf,
  type DraftAnyRule,
  type DraftCondition,
  type RuleDraft,
  type RuleGroup,
} from "./draft";
import { groupRules, openedEntryIds } from "./references";

export type RuleIssueTarget =
  | {
      readonly kind: "rule";
      readonly group: RuleGroup;
      readonly ruleId: string;
      readonly area: "rule";
    }
  | {
      readonly kind: "rule";
      readonly group: RuleGroup;
      readonly ruleId: string;
      readonly area: "condition";
      /** 同 `ConditionNode.path`。 */
      readonly conditionPath: ConditionPath;
      readonly side?: "left" | "right";
    }
  | {
      readonly kind: "rule";
      readonly group: RuleGroup;
      readonly ruleId: string;
      readonly area: "action";
      readonly field?: ActionField;
      /** 分批止盈的档位下标。 */
      readonly tier?: number;
    }
  | { readonly kind: "parameter"; readonly parameterId: string }
  | { readonly kind: "observation"; readonly observationId: string }
  /** 整组的问题（如「至少启用一条进出场规则」）。 */
  | { readonly kind: "group"; readonly group: RuleGroup }
  /**
   * 整份定义的问题（体积、历史回看合计等）。引用的币在归档里没有市场记录不在这里：服务端那是请求级错误（`readStrategyError`
   * 的 `code`），不是 `INVALID_DEFINITION` 的问题。
   */
  | { readonly kind: "definition" };

export interface RuleIssue {
  /**
   * 校验器的问题码；草稿自己的码：`missing_value`（空）、`invalid_number`（不是数）、`missing_action`、`empty_condition`、
   * `unknown_entry`（加仓 / 减仓 / 平仓指向没有开仓动作的 entry ID，平仓也查）。
   */
  readonly code: string;
  readonly message: string;
  /** 相对定义根的 JSON 路径。 */
  readonly path: readonly (string | number)[];
  readonly target: RuleIssueTarget;
}

type Path = StructuredStrategyIssue["path"];

/** 草稿里解析不了的数值文本：参数、观察点、规则里一律按字段报。 */
function numberIssues(
  value: unknown,
  path: Path,
  key?: string | number,
): StructuredStrategyIssue[] {
  if (typeof value === "string") {
    if (!isNumericKey(key) || parseNumberText(value) !== null) return [];
    return [
      value.trim() === ""
        ? { code: "missing_value", path, message: "Enter a number" }
        : { code: "invalid_number", path, message: `"${value}" is not a number` },
    ];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item: unknown, index) => numberIssues(item, [...path, index]));
  }
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([name, child]) =>
    name === "inputs" && !Array.isArray(child) && typeof child === "object" && child !== null
      ? Object.entries(child as Record<string, unknown>).flatMap(([input, binding]) =>
          numberIssues(binding, [...path, name, input], "value"),
        )
      : numberIssues(child, [...path, name], name),
  );
}

function emptyGroups(node: DraftCondition, path: Path): Path[] {
  if (node.kind === "not") return emptyGroups(node.condition, [...path, "condition"]);
  if (!isGroup(node)) return [];
  if (node.conditions.length === 0) return [path];
  return node.conditions.flatMap((child, index) =>
    emptyGroups(child, [...path, "conditions", index]),
  );
}

/** 加仓 / 减仓 / 平仓管的那笔仓位得有开仓动作开出来（服务端只查加仓 / 减仓；平仓指错了是静默不生效，这里一并挡住）。 */
function unknownEntry(
  rule: DraftAnyRule,
  path: Path,
  opened: ReadonlySet<string>,
): StructuredStrategyIssue[] {
  const action = rule.action;
  if (
    action === null ||
    (action.kind !== "add" && action.kind !== "reduce" && action.kind !== "close")
  )
    return [];
  if (action.entryId === "" || opened.has(action.entryId)) return [];
  return [
    {
      code: "unknown_entry",
      path: [...path, "action", "entryId"],
      ruleId: rule.id,
      message: `No open action uses entry ID "${action.entryId}"`,
    },
  ];
}

function ruleIssues(
  group: RuleGroup,
  rule: DraftAnyRule,
  index: number,
  opened: ReadonlySet<string>,
): StructuredStrategyIssue[] {
  const path = ["rules", group, index];
  return [
    ...unknownEntry(rule, path, opened),
    ...emptyGroups(rule.condition, [...path, "condition"]).map((at) => ({
      code: "empty_condition",
      path: at,
      ruleId: rule.id,
      message: "Add at least one condition",
    })),
    ...(rule.action === null
      ? [
          {
            code: "missing_action",
            path: [...path, "action"],
            ruleId: rule.id,
            message: "Choose an action",
          },
        ]
      : []),
  ];
}

/** 草稿自己的检查（校验器之前）：这些位置上校验器给的形状问题是同一件事，不再重复。 */
function draftIssues(draft: RuleDraft): StructuredStrategyIssue[] {
  const { customObservations: _pinned, rules, ...authored } = draft;
  const numbers = [...numberIssues(authored, []), ...numberIssues(rules, ["rules"])].map(
    (issue) => {
      const ruleId = ruleAt(draft, issue.path)?.id;
      return ruleId === undefined ? issue : { ...issue, ruleId };
    },
  );
  const opened = new Set(openedEntryIds(draft));
  const structural = (["entryExit", "exitManagement"] as const).flatMap((group) =>
    groupRules(draft, group).flatMap((rule, index) => ruleIssues(group, rule, index, opened)),
  );
  return [...numbers, ...structural];
}

/** 路径指到的规则（`["rules", 组, 下标, …]`）；不是规则内的路径为 undefined。 */
function ruleAt(draft: RuleDraft, path: Path): DraftAnyRule | undefined {
  const [head, group, index] = path;
  if (head !== "rules" || (group !== "entryExit" && group !== "exitManagement")) return undefined;
  return typeof index === "number" ? groupRules(draft, group)[index] : undefined;
}

const startsWith = (path: Path, prefix: Path) =>
  prefix.length <= path.length && prefix.every((segment, index) => path[index] === segment);

/** 草稿检查 + 校验器的全部问题（校验器在草稿已报位置下的问题去掉）。 */
function localIssues(draft: RuleDraft): {
  readonly issues: readonly StructuredStrategyIssue[];
  readonly definition: StructuredStrategyDefinition | null;
} {
  const own = draftIssues(draft);
  const validated = validateStructuredStrategyCore(definitionInputOf(draft));
  if (validated.ok && own.length === 0) return { issues: [], definition: validated.definition };
  const fromValidator = validated.ok
    ? []
    : validated.issues.filter(({ path }) => !own.some((issue) => startsWith(path, issue.path)));
  return { issues: [...own, ...fromValidator], definition: null };
}

function conditionTarget(
  root: DraftCondition,
  segments: Path,
): { readonly conditionPath: ConditionPath; readonly side?: "left" | "right" } {
  let node: DraftCondition | undefined = root;
  const consumed: (string | number)[] = [];
  let conditionPath: ConditionPath = [];
  for (let index = 0; index < segments.length && node !== undefined; index += 1) {
    const segment = segments[index];
    const next = segments[index + 1];
    if (node.kind === "not" && segment === "condition") {
      consumed.push(segment);
      node = node.condition;
    } else if (isGroup(node) && segment === "conditions" && typeof next === "number") {
      consumed.push(segment, next);
      node = node.conditions[next];
      conditionPath = [...consumed];
      index += 1;
    } else {
      if (segment === "left" || segment === "observation") return { conditionPath, side: "left" };
      if (segment === "right") return { conditionPath, side: "right" };
      break;
    }
  }
  return { conditionPath };
}

function targetOf(draft: RuleDraft, issue: StructuredStrategyIssue): RuleIssueTarget {
  const [head, second, , area, ...inner] = issue.path;
  if (head === "rules" && (second === "entryExit" || second === "exitManagement")) {
    const group = second;
    const rule = ruleAt(draft, issue.path);
    if (rule === undefined) return { kind: "group", group };
    const base = { kind: "rule", group, ruleId: rule.id } as const;
    if (area === "condition") return { ...base, area, ...conditionTarget(rule.condition, inner) };
    if (area === "action") return { ...base, area, ...actionFieldOf(rule.action?.kind, inner) };
    return { ...base, area: "rule" };
  }
  if (head === "parameters" && typeof second === "number") {
    const parameter = draft.parameters[second];
    if (parameter !== undefined) return { kind: "parameter", parameterId: parameter.id };
  }
  if (head === "observations" && typeof second === "number") {
    const observation = draft.observations[second];
    if (observation !== undefined) return { kind: "observation", observationId: observation.id };
  }
  if (head === "customObservations" && typeof second === "number") {
    // 钉住副本上的问题挂到引用它的观察点；下标按交出去的那份副本列表算
    const copy = pinnedCopiesOf(draft)[second];
    const observation = draft.observations.find(
      (candidate) =>
        candidate.kind === "custom" &&
        candidate.libraryId === copy?.libraryId &&
        candidate.revision === String(copy.revision),
    );
    if (observation !== undefined) return { kind: "observation", observationId: observation.id };
  }
  return { kind: "definition" };
}

/** 校验 / 服务端的问题 → 挂回草稿。 */
export function ruleIssuesOf(
  draft: RuleDraft,
  issues: readonly StructuredStrategyIssue[],
): RuleIssue[] {
  return issues.map(({ code, message, path, ...issue }) => ({
    code,
    message,
    path,
    target: targetOf(draft, { code, message, path, ...issue }),
  }));
}

/** 视图用：本地问题 + 服务端退回的问题（同码同路径只留一条）。 */
export function draftIssuesWithServer(
  draft: RuleDraft,
  serverIssues: readonly StructuredStrategyIssue[],
): RuleIssue[] {
  const local = localIssues(draft).issues;
  const key = ({ code, path }: StructuredStrategyIssue) => `${code}@${JSON.stringify(path)}`;
  const seen = new Set(local.map(key));
  return ruleIssuesOf(draft, [...local, ...serverIssues.filter((issue) => !seen.has(key(issue)))]);
}

export type RuleDraftDefinition =
  | { readonly ok: true; readonly definition: StructuredStrategyDefinition }
  | { readonly ok: false; readonly issues: readonly RuleIssue[] };

/** 草稿 → 保存版本的入参（`{ definition }`）；有问题时给全部问题（失败态列出全部）。 */
export function ruleDraftDefinition(draft: RuleDraft): RuleDraftDefinition {
  const { issues, definition } = localIssues(draft);
  return definition === null
    ? { ok: false, issues: ruleIssuesOf(draft, issues) }
    : { ok: true, definition };
}

/** 一条规则的问题：直接挂在它上面的，加上它用到的参数 / 观察点上的。 */
export function issuesOfRule(
  issues: readonly RuleIssue[],
  ruleId: string,
  uses: { readonly observations: ReadonlySet<string>; readonly parameters: ReadonlySet<string> },
): RuleIssue[] {
  return issues.filter(({ target }) =>
    target.kind === "rule"
      ? target.ruleId === ruleId
      : target.kind === "parameter"
        ? uses.parameters.has(target.parameterId)
        : target.kind === "observation"
          ? uses.observations.has(target.observationId)
          : false,
  );
}
