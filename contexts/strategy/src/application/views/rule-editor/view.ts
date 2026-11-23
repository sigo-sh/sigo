/**
 * 规则视图投影（SIG-210 / SIG-212，两壳共用，经 `/shell`）：草稿 → 两壳直接渲染的结构（形状见 `view.types.ts`）。只读的
 *「How it trades」与编辑页用同一份投影。
 */
import type BigNumber from "bignumber.js";

import type { StrategyVersion } from "../../../domain/entities/strategy";
import {
  builtinObservationIdOf,
  OBSERVATION_NUMBER_KEYS,
} from "../../../domain/structured/observationCatalog";
import { unallocatedTierPercent } from "../../../domain/structured/takeProfitTierAllocation";
import type { EntryType, SizeKind } from "./actionEdits";
import { innerOf, isGroup, isNegated, type ConditionPath } from "./conditionEdits";
import {
  parseNumberText,
  parseNumberTextBN,
  sameDraftDefinition,
  type DraftAction,
  type DraftAnyRule,
  type DraftCondition,
  type DraftExitManagementAction,
  type Fields,
  type RuleDraft,
  type RuleGroup,
} from "./draft";
import { draftIssuesWithServer, issuesOfRule, type RuleIssue } from "./issues";
import { ruleEditorStateOf, type RuleEditorState } from "./reducer";
import {
  groupRules,
  openedEntryIds,
  parameterReferenced,
  referenceCounts,
  type ReferenceCounts,
} from "./references";
import type {
  ActionView,
  ConditionNode,
  ExitView,
  LevelView,
  NumberField,
  ObservationOperand,
  ObservationSummary,
  RuleEditorView,
  RuleGroupView,
  RuleItemView,
  RuleView,
  SizeView,
  TakeProfitView,
} from "./view.types";

type DraftNumber = string | { readonly kind: "parameter"; readonly id: string };

interface Projection {
  readonly draft: RuleDraft;
  readonly counts: ReferenceCounts;
}

function numberField({ draft, counts }: Projection, value: DraftNumber): NumberField {
  if (typeof value === "string") return { source: "literal", text: value };
  const parameter = draft.parameters.find(({ id }) => id === value.id);
  return {
    source: "parameter",
    parameterId: value.id,
    title: parameter?.title ?? null,
    text: parameter?.defval ?? "",
    kind: parameter?.kind ?? "float",
    min: parameter?.minval ?? null,
    max: parameter?.maxval ?? null,
    uses: counts.parameters.get(value.id) ?? 0,
  };
}

function observationSummary(
  projection: Projection,
  id: string,
  seen: ReadonlySet<string> = new Set(),
): ObservationSummary {
  const observation = projection.draft.observations.find((candidate) => candidate.id === id);
  if (observation === undefined) return { source: "missing", id };
  const uses = projection.counts.observations.get(id) ?? 0;
  const label = observation.label ?? null;
  if (observation.kind === "custom") {
    const revision =
      observation.revision === undefined ? null : parseNumberText(observation.revision);
    const copy = projection.draft.customObservations?.find(
      (candidate) =>
        candidate.libraryId === observation.libraryId && candidate.revision === revision,
    );
    return {
      source: "custom",
      id,
      label,
      libraryId: observation.libraryId,
      revision,
      name: copy?.name ?? null,
      output: copy?.output ?? null,
      uses,
    };
  }
  const fields = observation as unknown as Fields;
  const settings = Object.fromEntries(
    OBSERVATION_NUMBER_KEYS.flatMap((key) =>
      fields[key] === undefined ? [] : [[key, numberField(projection, fields[key] as DraftNumber)]],
    ),
  );
  const source = fields["source"] as
    { readonly id: string; readonly barsAgo?: string | undefined } | undefined;
  return {
    source: "builtin",
    id,
    label,
    entryId: builtinObservationIdOf(observation)!,
    coin: (fields["coin"] as string | undefined) ?? null,
    interval: (fields["interval"] as string | undefined) ?? null,
    settings,
    output: (fields["output"] as string | undefined) ?? null,
    // 指标的来源成环时（校验会报 observation_cycle）不再往下展开
    input:
      source === undefined || seen.has(source.id)
        ? null
        : operand(projection, source, new Set([...seen, id])),
    uses,
  };
}

function operand(
  projection: Projection,
  ref: { readonly id: string; readonly barsAgo?: string | undefined },
  seen?: ReadonlySet<string>,
): ObservationOperand {
  return {
    observationId: ref.id,
    barsAgo: ref.barsAgo ?? "0",
    observation: observationSummary(projection, ref.id, seen),
  };
}

function conditionNode(
  projection: Projection,
  node: DraftCondition,
  path: ConditionPath,
): ConditionNode {
  const negated = isNegated(node);
  // 被 not 包着时，里面那层的路径要穿过每一层 not
  let innerPath = path;
  let inner = node;
  while (inner.kind === "not") {
    innerPath = [...innerPath, "condition"];
    inner = inner.condition;
  }
  if (isGroup(inner)) {
    return {
      kind: "group",
      path,
      negated,
      join: inner.kind,
      children: inner.conditions.map((child, index) =>
        conditionNode(projection, child, [...innerPath, "conditions", index]),
      ),
    };
  }
  if (inner.kind === "true") {
    return { kind: "truth", path, negated, observation: operand(projection, inner.observation) };
  }
  const leaf = innerOf(inner) as Extract<DraftCondition, { kind: "compare" | "cross" }>;
  return {
    kind: "comparison",
    path,
    negated,
    comparison:
      leaf.kind === "cross" ? (leaf.direction === "above" ? "crossAbove" : "crossBelow") : leaf.op,
    left: operand(projection, leaf.left),
    right:
      leaf.right.kind === "observation"
        ? { kind: "observation", operand: operand(projection, leaf.right) }
        : { kind: "value", value: numberField(projection, leaf.right) },
  };
}

function level(projection: Projection, value: Fields): LevelView {
  return {
    kind: value["kind"] === "price" ? "price" : "percent",
    value: numberField(projection, value["value"] as DraftNumber),
  };
}

function size(projection: Projection, value: Fields): SizeView {
  return {
    kind: value["kind"] as SizeKind,
    value: numberField(projection, value["value"] as DraftNumber),
  };
}

function takeProfit(projection: Projection, exit: Fields): TakeProfitView {
  const tiers = exit["takeProfitTiers"] as readonly Fields[] | undefined;
  if (tiers !== undefined) {
    const quantities = tiers.map((tier) => parseNumberTextBN(tier["qtyPercent"] as string));
    const filled = quantities.filter((qty): qty is BigNumber => qty !== null);
    return {
      mode: "steps",
      tiers: tiers.map((tier) => ({
        level: level(projection, tier["level"] as Fields),
        qtyPercent: tier["qtyPercent"] as string,
      })),
      unallocatedPercent:
        filled.length === quantities.length ? unallocatedTierPercent(filled).toFixed() : null,
    };
  }
  const single = exit["takeProfit"] as Fields | undefined;
  return single === undefined ? { mode: "off" } : { mode: "one", level: level(projection, single) };
}

function exitView(projection: Projection, exit: Fields | undefined): ExitView | null {
  if (exit === undefined) return null;
  const stop = exit["stopLoss"] as Fields | undefined;
  const trailing = exit["trailingStop"] as Fields | undefined;
  const activation = trailing?.["activationPrice"] as Fields | undefined;
  return {
    id: exit["id"] as string,
    stopLoss:
      stop === undefined
        ? null
        : {
            ...level(projection, stop),
            reference: stop["reference"] === "signalClose" ? "signalClose" : "entry",
          },
    takeProfit: takeProfit(projection, exit),
    trailingStop:
      trailing === undefined
        ? null
        : {
            distance: level(projection, trailing["distance"] as Fields),
            activation:
              activation === undefined
                ? null
                : numberField(projection, activation["value"] as DraftNumber),
          },
    reason: (exit["reason"] as string | undefined) ?? null,
  };
}

function entryType(action: Fields): EntryType {
  const limit = action["limitPrice"] !== undefined;
  if (action["triggerPrice"] !== undefined) return limit ? "stopLimit" : "stop";
  return limit ? "limit" : "market";
}

function actionView(
  projection: Projection,
  action: DraftAction | DraftExitManagementAction,
): ActionView {
  const fields = action as unknown as Fields;
  const notify = fields["notify"] === true;
  const reason = (fields["reason"] as string | undefined) ?? null;
  const optional = (key: string) => {
    const value = fields[key] as Fields | undefined;
    return value === undefined ? null : numberField(projection, value["value"] as DraftNumber);
  };
  switch (action.kind) {
    case "open":
      return {
        kind: "open",
        direction: action.direction,
        entryId: action.entryId,
        entryType: entryType(fields),
        size: action.size === undefined ? null : size(projection, action.size),
        limitPrice: optional("limitPrice"),
        triggerPrice: optional("triggerPrice"),
        exit: exitView(projection, fields["exit"] as Fields | undefined),
        notify,
        reason,
      };
    case "add":
      return {
        kind: "add",
        entryId: action.entryId,
        size: size(projection, action.size),
        maxAdds: action.maxAdds === undefined ? null : numberField(projection, action.maxAdds),
        notify,
        reason,
      };
    case "reduce":
      return {
        kind: "reduce",
        entryId: action.entryId,
        percent: numberField(projection, action.percent),
        notify,
        reason,
      };
    case "close":
      return { kind: "close", entryId: action.entryId, notify, reason };
    case "skip":
      return { kind: "skip", notify };
    case "notify":
      return { kind: "notify" };
    case "moveStop":
      return action.to.kind === "breakeven"
        ? { kind: "moveStop", to: "breakeven", value: null }
        : { kind: "moveStop", to: action.to.side, value: numberField(projection, action.to.value) };
    case "moveTakeProfit":
      return { kind: "moveTakeProfit", value: numberField(projection, action.to.value) };
  }
}

function ruleItem(
  projection: Projection,
  issues: readonly RuleIssue[],
  group: RuleGroup,
  rule: DraftAnyRule,
  index: number,
): RuleItemView {
  const uses = referenceCounts(projection.draft, [rule]);
  const empty = isGroup(rule.condition) && rule.condition.conditions.length === 0;
  return {
    id: rule.id,
    group,
    index,
    name: rule.name ?? null,
    enabled: rule.enabled !== false,
    condition: empty ? null : conditionNode(projection, rule.condition, []),
    action: rule.action === null ? null : actionView(projection, rule.action),
    issues: issuesOfRule(issues, rule.id, {
      observations: new Set(uses.observations.keys()),
      parameters: new Set(uses.parameters.keys()),
    }),
  };
}

/** `baselineParameters`：起草时定义里就有的参数（删掉它们会影响沿用旧运行配置的回测 / 换版本）。 */
function ruleView(
  draft: RuleDraft,
  issues: readonly RuleIssue[],
  baselineParameters: ReadonlySet<string>,
): RuleView {
  const projection: Projection = { draft, counts: referenceCounts(draft) };
  const group = (name: RuleGroup, rules: readonly DraftAnyRule[]): RuleGroupView => ({
    group: name,
    rules: rules.map((rule, index) => ruleItem(projection, issues, name, rule, index)),
    issues: issues.filter(({ target }) => target.kind === "group" && target.group === name),
  });
  return {
    groups: [
      group("entryExit", draft.rules.entryExit),
      group("exitManagement", groupRules(draft, "exitManagement")),
    ],
    observations: draft.observations
      .filter(({ id }) => projection.counts.observations.has(id))
      .map(({ id }) => observationSummary(projection, id)),
    parameters: draft.parameters.map((parameter) => {
      const removable = !parameterReferenced(draft, parameter.id);
      return {
        id: parameter.id,
        title: parameter.title,
        kind: parameter.kind,
        text: parameter.defval,
        min: parameter.minval ?? null,
        max: parameter.maxval ?? null,
        uses: projection.counts.parameters.get(parameter.id) ?? 0,
        removable,
        removeConsequence:
          removable && baselineParameters.has(parameter.id) ? "breaks_existing_run_configs" : null,
      };
    }),
    entryIds: openedEntryIds(draft),
    issues,
  };
}

/** 编辑页的投影：规则视图 + 全部问题（本地校验与服务端退回的）+ 是否改过。 */
export function ruleEditorView(state: RuleEditorState): RuleEditorView {
  const issues = draftIssuesWithServer(state.draft, state.serverIssues);
  return {
    ...ruleView(state.draft, issues, new Set(state.baseline.parameters.map(({ id }) => id))),
    dirty: !sameDraftDefinition(state.draft, state.baseline),
  };
}

export type StrategyRules =
  | { readonly kind: "rules"; readonly view: RuleView }
  /** 纯代码版本：没有结构化定义，不可视化（「How it trades」照旧给说明与参数，代码在 ⋯ → View code）。 */
  | { readonly kind: "code" };

/** 只读的「How it trades」：版本的规则视图；纯代码版本为 `code`。 */
export function strategyRulesOf(version: Pick<StrategyVersion, "definition">): StrategyRules {
  if (version.definition === undefined) return { kind: "code" };
  const state = ruleEditorStateOf(version.definition);
  return {
    kind: "rules",
    view: ruleView(
      state.draft,
      draftIssuesWithServer(state.draft, []),
      new Set(state.draft.parameters.map(({ id }) => id)),
    ),
  };
}
