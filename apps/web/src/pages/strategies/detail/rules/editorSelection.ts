// 编辑页右栏的选中项（SIG-210）：参数总表、某个条件的详情、挑观察点、某条规则的动作表单。草稿一改，选中的规则 / 条件可能已经不在
// （删掉了、路径变了），渲染时按当前视图校正，找不到就回到参数总表。
import type {
  ActionField,
  ConditionNode,
  ConditionPath,
  ConditionRight,
  NewCondition,
  ObservationChoice,
  RuleIssue,
  RuleItemView,
  RuleView,
} from "@sigla/strategy";

/** 挑观察点是为了什么：新加条件（加进根或某个子组）、换条件左边的观察点、比较对象改成另一个观察点。 */
export type PickTarget =
  | { readonly kind: "add"; readonly into?: ConditionPath }
  | { readonly kind: "left"; readonly path: ConditionPath }
  | { readonly kind: "right"; readonly path: ConditionPath };

export type EditorSelection =
  | { readonly kind: "params" }
  | { readonly kind: "condition"; readonly ruleId: string; readonly path: ConditionPath }
  | { readonly kind: "pick"; readonly ruleId: string; readonly target: PickTarget }
  | { readonly kind: "action"; readonly ruleId: string };

export const PARAMS_SELECTION: EditorSelection = { kind: "params" };

export function samePath(a: ConditionPath, b: ConditionPath): boolean {
  return a.length === b.length && a.every((segment, index) => segment === b[index]);
}

export function findRule(view: RuleView, ruleId: string): RuleItemView | null {
  for (const group of view.groups) {
    const rule = group.rules.find(({ id }) => id === ruleId);
    if (rule !== undefined) return rule;
  }
  return null;
}

/** 条件树里路径为 `path` 的节点。 */
export function conditionAt(node: ConditionNode | null, path: ConditionPath): ConditionNode | null {
  if (node === null) return null;
  if (samePath(node.path, path)) return node;
  if (node.kind !== "group") return null;
  for (const child of node.children) {
    const found = conditionAt(child, path);
    if (found !== null) return found;
  }
  return null;
}

/** 选中项按当前视图校正：规则或条件不在了就回到参数总表。 */
export function liveSelection(view: RuleView, selection: EditorSelection): EditorSelection {
  if (selection.kind === "params") return selection;
  const rule = findRule(view, selection.ruleId);
  if (rule === null) return PARAMS_SELECTION;
  if (selection.kind === "condition") {
    const node = conditionAt(rule.condition, selection.path);
    return node === null || node.kind === "group" ? PARAMS_SELECTION : selection;
  }
  if (selection.kind === "pick" && selection.target.kind !== "add") {
    return conditionAt(rule.condition, selection.target.path) === null
      ? PARAMS_SELECTION
      : selection;
  }
  return selection;
}

/** 新加的条件会落在哪（加完直接选中它）：加进组就是组的最后一个成员，加到单个条件上会和它包成一组、排第二。 */
export function addedConditionPath(rule: RuleItemView, into?: ConditionPath): ConditionPath | null {
  const target = into === undefined ? rule.condition : conditionAt(rule.condition, into);
  if (target === null) return into === undefined ? ["conditions", 0] : null;
  if (target.kind === "group" && (into !== undefined || !target.negated)) {
    const sibling = target.children[0];
    if (sibling === undefined) return target.negated ? null : [...target.path, "conditions", 0];
    return [...sibling.path.slice(0, -1), target.children.length];
  }
  return [...target.path, "conditions", 1];
}

/** 挂在某个条件上的问题。 */
export function conditionIssues(rule: RuleItemView, path: ConditionPath): RuleIssue[] {
  return rule.issues.filter(
    ({ target }) =>
      target.kind === "rule" && target.area === "condition" && samePath(target.conditionPath, path),
  );
}

/** 挂在动作某个字段上的问题（分批止盈按档位）。 */
export function actionIssue(
  rule: RuleItemView,
  field: ActionField,
  tier?: number,
): RuleIssue | null {
  return (
    rule.issues.find(
      ({ target }) =>
        target.kind === "rule" &&
        target.area === "action" &&
        target.field === field &&
        (tier === undefined || target.tier === tier),
    ) ?? null
  );
}

/** 挂在动作上但认不出字段的问题（如缺动作），表单顶上列出。 */
export function actionLevelIssues(rule: RuleItemView): RuleIssue[] {
  return rule.issues.filter(
    ({ target }) =>
      target.kind === "rule" && target.area === "action" && target.field === undefined,
  );
}

type Comparison = Extract<ConditionNode, { kind: "comparison" }>;

/** 比较条件现在的右边，换左边观察点时原样带过去。 */
export function currentRight(node: Comparison): ConditionRight {
  if (node.right.kind === "observation") {
    const { operand } = node.right;
    return {
      kind: "observation",
      choice: { kind: "existing", observationId: operand.observationId },
      barsAgo: operand.barsAgo,
    };
  }
  const { value } = node.right;
  return value.source === "parameter"
    ? { kind: "parameter", parameterId: value.parameterId }
    : { kind: "value", text: value.text };
}

/** 换条件左边的观察点：比较方式与右边保留；原来是「为真」的改成「大于一个待填的数值」。 */
export function withLeft(
  node: Exclude<ConditionNode, { kind: "group" }>,
  left: ObservationChoice,
  isBoolean: boolean,
): NewCondition {
  if (isBoolean) return { left, comparison: "isTrue", negated: node.negated };
  if (node.kind === "truth") return { left, comparison: "gt", negated: node.negated };
  return {
    left,
    barsAgo: node.left.barsAgo,
    comparison: node.comparison,
    right: currentRight(node),
    negated: node.negated,
  };
}

/** 比较对象改成另一个观察点。 */
export function withRightObservation(node: Comparison, right: ObservationChoice): NewCondition {
  return {
    left: { kind: "existing", observationId: node.left.observationId },
    barsAgo: node.left.barsAgo,
    comparison: node.comparison,
    right: { kind: "observation", choice: right },
    negated: node.negated,
  };
}

/** 比较对象改回一个数值：新建待填的阈值参数。 */
export function withRightValue(node: Comparison, title: string): NewCondition {
  return {
    left: { kind: "existing", observationId: node.left.observationId },
    barsAgo: node.left.barsAgo,
    comparison: node.comparison,
    right: { kind: "value", text: "", title },
    negated: node.negated,
  };
}
