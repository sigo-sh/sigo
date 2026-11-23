/**
 * 条件编辑（SIG-210 / SIG-212）。条件树保持定义原样（`not` 包裹），一个条件按「相对规则 `condition` 的路径」寻址：路径指到
 * 这个条件最外层（被 `not` 包着时指到 `not`），由 `ruleEditorView` 给出，壳原样回传。
 *
 * 票面「开关条件」的落地口径（2026-11-20 协调者定）：DSL 的条件没有启用开关（不改 DSL），开关落在规则（`toggleRule`）；
 * 条件只有取非（`setNegated`）与删除（`removeCondition`）。
 */
import {
  builtinObservationEntry,
  type BuiltinObservationEntry,
} from "../../../domain/structured/observationCatalog";
import type { DraftCondition, DraftParameter, RuleDraft } from "./draft";
import {
  catalogIdOfObservation,
  resolveObservationChoice,
  type ObservationChoice,
} from "./observationChoice";
import { ownParameter, setParameterText } from "./parameterEdits";
import { freshId, freshTitle, rulesOf } from "./references";
import { updateRule } from "./ruleEdits";

export type ConditionPath = readonly (string | number)[];

/** 比较方式：四种大小比较 + 等于 / 不等于、上穿 / 下穿、「为真」（只给真假型的自定义观察点）。 */
export type Comparison =
  "gt" | "gte" | "lt" | "lte" | "eq" | "neq" | "crossAbove" | "crossBelow" | "isTrue";

/** 比较的右边：一个数值（落成新参数，DSL 的右边不收字面量）、已有参数、或另一个观察点。 */
export type ConditionRight =
  /** `title` 由壳给（可翻译）；没给用目录项 id，重名追加序号。 */
  | { readonly kind: "value"; readonly text: string; readonly title?: string }
  | { readonly kind: "parameter"; readonly parameterId: string }
  | { readonly kind: "observation"; readonly choice: ObservationChoice; readonly barsAgo?: string };

export interface NewCondition {
  readonly left: ObservationChoice;
  /** 左边取前几根（缺省 / "0" = 最新一根）。 */
  readonly barsAgo?: string;
  readonly comparison: Comparison;
  /** `isTrue` 不用；其余缺省时按一个待填的数值。 */
  readonly right?: ConditionRight;
  readonly negated?: boolean;
}

export type ConditionEdit =
  /** 往条件组里加一个条件；`into` 缺省为根。目标不是组时，把它和新条件包成「全部满足」。 */
  | {
      readonly type: "addCondition";
      readonly ruleId: string;
      readonly into?: ConditionPath;
      readonly condition: NewCondition;
    }
  | {
      readonly type: "replaceCondition";
      readonly ruleId: string;
      readonly path: ConditionPath;
      readonly condition: NewCondition;
    }
  /** 删掉一个条件；删的是根时规则变成没有条件（保存时报出来）。 */
  | { readonly type: "removeCondition"; readonly ruleId: string; readonly path: ConditionPath }
  | {
      readonly type: "setJoin";
      readonly ruleId: string;
      readonly path: ConditionPath;
      readonly join: "and" | "or";
    }
  | {
      readonly type: "setNegated";
      readonly ruleId: string;
      readonly path: ConditionPath;
      readonly negated: boolean;
    }
  | {
      readonly type: "setComparison";
      readonly ruleId: string;
      readonly path: ConditionPath;
      readonly comparison: Comparison;
      /** 从「为真」改成比较时要新建阈值参数：它的标题（同 `ConditionRight` 的 `value.title`）。 */
      readonly title?: string;
    }
  /** 取前几根：空串或 "0" = 最新一根。 */
  | {
      readonly type: "setBarsAgo";
      readonly ruleId: string;
      readonly path: ConditionPath;
      readonly side: "left" | "right";
      readonly text: string;
    }
  /** 调阈值：改这个条件右边那个参数的默认值（右边是观察点时不动）。 */
  | {
      readonly type: "setThreshold";
      readonly ruleId: string;
      readonly path: ConditionPath;
      readonly text: string;
    };

type Group = Extract<DraftCondition, { kind: "and" | "or" }>;
type Leaf = Exclude<DraftCondition, Group | { kind: "not" }>;

/** 「全部满足 / 任一满足」组（`kind` 本身是联合，`===` 连判收窄不了，用类型守卫）。 */
export function isGroup(node: DraftCondition): node is Group {
  return node.kind === "and" || node.kind === "or";
}
type ObservationRefDraft = Extract<Leaf, { kind: "true" }>["observation"];

const EMPTY_GROUP: DraftCondition = { kind: "and", conditions: [] };

function child(node: DraftCondition, segment: string | number): DraftCondition | undefined {
  if (node.kind === "not" && segment === "condition") return node.condition;
  if (isGroup(node) && typeof segment === "number") {
    return node.conditions[segment];
  }
  return undefined;
}

export function conditionAt(root: DraftCondition, path: ConditionPath): DraftCondition | undefined {
  let node: DraftCondition | undefined = root;
  for (const segment of path) {
    if (node === undefined || segment === "conditions") continue;
    node = child(node, segment);
  }
  return node;
}

/** 把路径上的那个条件换成 `replace` 的结果；路径不存在原样返回。 */
function replaceAt(
  root: DraftCondition,
  path: ConditionPath,
  replace: (node: DraftCondition) => DraftCondition,
): DraftCondition {
  const segments = path.filter((segment) => segment !== "conditions");
  const walk = (node: DraftCondition, index: number): DraftCondition => {
    if (index === segments.length) return replace(node);
    const segment = segments[index]!;
    if (node.kind === "not" && segment === "condition") {
      return { ...node, condition: walk(node.condition, index + 1) };
    }
    if (isGroup(node) && typeof segment === "number") {
      const target = node.conditions[segment];
      if (target === undefined) return node;
      return {
        ...node,
        conditions: node.conditions.map((item, at) =>
          at === segment ? walk(target, index + 1) : item,
        ),
      };
    }
    return node;
  };
  return walk(root, 0);
}

/** 剥掉 `not` 改里面的条件，外面的 `not` 原样保留。 */
function updateInner(
  node: DraftCondition,
  update: (inner: DraftCondition) => DraftCondition,
): DraftCondition {
  return node.kind === "not"
    ? { ...node, condition: updateInner(node.condition, update) }
    : update(node);
}

function withBarsAgo(ref: ObservationRefDraft, text: string | undefined): ObservationRefDraft {
  const { barsAgo: _barsAgo, ...rest } = ref;
  const trimmed = text?.trim() ?? "";
  return trimmed === "" || trimmed === "0" ? rest : { ...rest, barsAgo: trimmed };
}

const THRESHOLD_ID_SUFFIX = "-threshold";
const THRESHOLD_ID_PREFIX = 64 - THRESHOLD_ID_SUFFIX.length - 4;

/** 新阈值参数：类型与范围取左边观察点的目录项（自定义观察点按小数、不设范围）。 */
function addThresholdParameter(
  draft: RuleDraft,
  observationId: string,
  right: { readonly text: string; readonly title?: string },
): { readonly draft: RuleDraft; readonly id: string } {
  const entryId = catalogIdOfObservation(draft, observationId);
  const threshold: BuiltinObservationEntry["threshold"] =
    entryId === null ? { kind: "float" } : builtinObservationEntry(entryId).threshold;
  // ID 上限 64：观察点 ID 太长时截它的前段，`-threshold` 与去重序号都留得下
  const id = freshId(
    `${observationId.slice(0, THRESHOLD_ID_PREFIX)}${THRESHOLD_ID_SUFFIX}`,
    draft.parameters.map((parameter) => parameter.id),
  );
  const title = freshTitle(
    right.title?.trim() || (entryId ?? observationId),
    draft.parameters.map((parameter) => parameter.title),
  );
  const parameter: DraftParameter = {
    id,
    title,
    kind: threshold.kind,
    defval: right.text,
    ...(threshold.min === undefined ? {} : { minval: String(threshold.min) }),
    ...(threshold.max === undefined ? {} : { maxval: String(threshold.max) }),
  };
  return { draft: { ...draft, parameters: [...draft.parameters, parameter] }, id };
}

type Operand = Extract<Leaf, { kind: "compare" }>["right"];

function comparisonLeaf(
  comparison: Exclude<Comparison, "isTrue">,
  left: ObservationRefDraft,
  right: Operand,
): Leaf {
  if (comparison === "crossAbove" || comparison === "crossBelow") {
    return {
      kind: "cross",
      direction: comparison === "crossAbove" ? "above" : "below",
      left,
      right,
    };
  }
  return { kind: "compare", op: comparison, left, right };
}

/** 按 `NewCondition` 造条件（需要的观察点与阈值参数一并加进草稿）。 */
function buildCondition(
  draft: RuleDraft,
  condition: NewCondition,
): { readonly draft: RuleDraft; readonly condition: DraftCondition } {
  const left = resolveObservationChoice(draft, condition.left);
  const leftRef = withBarsAgo({ kind: "observation", id: left.id }, condition.barsAgo);
  let next = left.draft;
  let leaf: Leaf;
  if (condition.comparison === "isTrue") {
    leaf = { kind: "true", observation: leftRef };
  } else {
    const right = condition.right ?? { kind: "value", text: "" };
    let operand: Operand;
    if (right.kind === "parameter") {
      operand = { kind: "parameter", id: right.parameterId };
    } else if (right.kind === "observation") {
      const resolved = resolveObservationChoice(next, right.choice);
      next = resolved.draft;
      operand = withBarsAgo({ kind: "observation", id: resolved.id }, right.barsAgo);
    } else {
      const parameter = addThresholdParameter(next, left.id, right);
      next = parameter.draft;
      operand = { kind: "parameter", id: parameter.id };
    }
    leaf = comparisonLeaf(condition.comparison, leftRef, operand);
  }
  return {
    draft: next,
    condition: condition.negated === true ? { kind: "not", condition: leaf } : leaf,
  };
}

function setComparison(
  draft: RuleDraft,
  inner: DraftCondition,
  comparison: Comparison,
  title: string | undefined,
) {
  if (isGroup(inner) || inner.kind === "not") return { draft, inner };
  const left = inner.kind === "true" ? inner.observation : inner.left;
  if (comparison === "isTrue") return { draft, inner: { kind: "true", observation: left } as Leaf };
  if (inner.kind !== "true") return { draft, inner: comparisonLeaf(comparison, left, inner.right) };
  const parameter = addThresholdParameter(draft, left.id, {
    text: "",
    ...(title === undefined ? {} : { title }),
  });
  return {
    draft: parameter.draft,
    inner: comparisonLeaf(comparison, left, { kind: "parameter", id: parameter.id }),
  };
}

/** 在一条规则的条件树上改；需要往草稿里加观察点 / 参数的编辑先算好草稿再写回条件。 */
function editTree(
  draft: RuleDraft,
  ruleId: string,
  edit: (root: DraftCondition, draft: RuleDraft) => { draft: RuleDraft; root: DraftCondition },
): RuleDraft {
  let result = draft;
  const updated = updateRule(draft, ruleId, (rule) => {
    const next = edit(rule.condition, draft);
    result = next.draft;
    return { ...rule, condition: next.root };
  });
  if (updated === draft) return draft;
  return { ...result, rules: updated.rules };
}

export function applyConditionEdit(draft: RuleDraft, edit: ConditionEdit): RuleDraft {
  switch (edit.type) {
    case "addCondition":
      return editTree(draft, edit.ruleId, (root, current) => {
        const built = buildCondition(current, edit.condition);
        return {
          draft: built.draft,
          // 规则层级（不给 `into`）：根是没被取非的组就加进去，否则（单个条件、被取非的组）和新条件包成「全部满足」，
          // 新条件不落进 not 里。给了 `into`：目标是组（被 not 包着也算）就加进组里，是单个条件就包成「全部满足」。
          root:
            edit.into === undefined
              ? isGroup(root)
                ? { ...root, conditions: [...root.conditions, built.condition] }
                : { kind: "and", conditions: [root, built.condition] }
              : replaceAt(root, edit.into, (node) =>
                  isGroup(innerOf(node))
                    ? updateInner(node, (group) =>
                        isGroup(group)
                          ? { ...group, conditions: [...group.conditions, built.condition] }
                          : group,
                      )
                    : { kind: "and", conditions: [node, built.condition] },
                ),
        };
      });
    case "replaceCondition":
      return editTree(draft, edit.ruleId, (root, current) => {
        const built = buildCondition(current, edit.condition);
        return { draft: built.draft, root: replaceAt(root, edit.path, () => built.condition) };
      });
    case "removeCondition":
      return editTree(draft, edit.ruleId, (root, current) => {
        if (edit.path.length === 0) return { draft: current, root: EMPTY_GROUP };
        const index = edit.path.at(-1);
        return {
          draft: current,
          root: replaceAt(root, edit.path.slice(0, -2), (group) =>
            isGroup(group)
              ? { ...group, conditions: group.conditions.filter((_, at) => at !== index) }
              : group,
          ),
        };
      });
    case "setJoin":
      return editTree(draft, edit.ruleId, (root, current) => ({
        draft: current,
        root: replaceAt(root, edit.path, (node) =>
          updateInner(node, (inner) => (isGroup(inner) ? { ...inner, kind: edit.join } : inner)),
        ),
      }));
    case "setNegated":
      return editTree(draft, edit.ruleId, (root, current) => ({
        draft: current,
        root: replaceAt(root, edit.path, (node) => {
          if (isNegated(node) === edit.negated) return node;
          return node.kind === "not" ? node.condition : { kind: "not", condition: node };
        }),
      }));
    case "setComparison":
      return editTree(draft, edit.ruleId, (root, current) => {
        let next = current;
        const updatedRoot = replaceAt(root, edit.path, (node) =>
          updateInner(node, (inner) => {
            const result = setComparison(next, inner, edit.comparison, edit.title);
            next = result.draft;
            return result.inner;
          }),
        );
        return { draft: next, root: updatedRoot };
      });
    case "setBarsAgo":
      return editTree(draft, edit.ruleId, (root, current) => ({
        draft: current,
        root: replaceAt(root, edit.path, (node) =>
          updateInner(node, (inner) => {
            if (inner.kind === "true") {
              return edit.side === "left"
                ? { ...inner, observation: withBarsAgo(inner.observation, edit.text) }
                : inner;
            }
            if (inner.kind !== "compare" && inner.kind !== "cross") return inner;
            if (edit.side === "left") return { ...inner, left: withBarsAgo(inner.left, edit.text) };
            return inner.right.kind === "observation"
              ? { ...inner, right: withBarsAgo(inner.right, edit.text) }
              : inner;
          }),
        ),
      }));
    case "setThreshold": {
      const rule = rulesOf(draft).find(([, candidate]) => candidate.id === edit.ruleId)?.[1];
      const node = rule === undefined ? undefined : conditionAt(rule.condition, edit.path);
      const inner = node === undefined ? undefined : innerOf(node);
      if (inner?.kind !== "compare" && inner?.kind !== "cross") return draft;
      if (inner.right.kind !== "parameter") return draft;
      // 阈值参数别处也在用：只给这个条件复制一份再改（写时复制）
      const owned = ownParameter(draft, inner.right.id);
      const target =
        owned.id === inner.right.id
          ? owned.draft
          : retargetOperand(owned.draft, edit.ruleId, edit.path, "right", {
              kind: "parameter",
              id: owned.id,
            });
      return setParameterText(target, owned.id, edit.text);
    }
  }
}

/** 把一个条件某一边的引用改指到 `to`（观察点保留取前几根）；写时复制用。 */
export function retargetOperand(
  draft: RuleDraft,
  ruleId: string,
  path: ConditionPath,
  side: "left" | "right",
  to: { readonly kind: "observation" | "parameter"; readonly id: string },
): RuleDraft {
  return editTree(draft, ruleId, (root, current) => ({
    draft: current,
    root: replaceAt(root, path, (node) =>
      updateInner(node, (inner) => {
        if (inner.kind === "true") {
          return side === "left" && to.kind === "observation"
            ? { ...inner, observation: { ...inner.observation, id: to.id } }
            : inner;
        }
        if (inner.kind !== "compare" && inner.kind !== "cross") return inner;
        if (side === "left") {
          return to.kind === "observation"
            ? { ...inner, left: { ...inner.left, id: to.id } }
            : inner;
        }
        return inner.right.kind === to.kind
          ? { ...inner, right: { ...inner.right, id: to.id } }
          : inner;
      }),
    ),
  }));
}

/** 剥掉全部 `not` 之后的条件。 */
export function innerOf(node: DraftCondition): DraftCondition {
  return node.kind === "not" ? innerOf(node.condition) : node;
}

/** 奇数层 `not` 即取非。 */
export function isNegated(node: DraftCondition): boolean {
  return node.kind === "not" ? !isNegated(node.condition) : false;
}
