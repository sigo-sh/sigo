/**
 * 草稿里的引用（SIG-210 / SIG-212）：规则用到哪些观察点与参数（含间接：指标的 `source`、长度参数、自定义观察点的输入绑定），
 * 每个被用了几次，编辑后「这次变成没人用」的观察点 / 参数的清理，以及新名字的去重。
 */
import type { DraftAnyRule, DraftObservation, RuleDraft, RuleGroup } from "./draft";

export interface ReferenceCounts {
  readonly observations: ReadonlyMap<string, number>;
  readonly parameters: ReadonlyMap<string, number>;
}

/** 值里出现的 `{ kind: "observation" | "parameter", id }` 引用（条件、动作、观察点的字段都只以这种形状引用）。 */
function collectRefs(
  value: unknown,
  visit: (kind: "observation" | "parameter", id: string) => void,
): void {
  if (Array.isArray(value)) {
    for (const item of value) collectRefs(item, visit);
    return;
  }
  if (typeof value !== "object" || value === null) return;
  const record = value as Record<string, unknown>;
  if (
    (record["kind"] === "observation" || record["kind"] === "parameter") &&
    typeof record["id"] === "string"
  ) {
    visit(record["kind"], record["id"]);
    return;
  }
  for (const child of Object.values(record)) collectRefs(child, visit);
}

export function rulesOf(draft: RuleDraft): readonly (readonly [RuleGroup, DraftAnyRule])[] {
  return (["entryExit", "exitManagement"] as const).flatMap((group) =>
    groupRules(draft, group).map((rule) => [group, rule] as const),
  );
}

/** 一组规则（含停用的）直接与间接用到的观察点、参数，带次数。 */
export function referenceCounts(
  draft: RuleDraft,
  rules: readonly DraftAnyRule[] = rulesOf(draft).map(([, rule]) => rule),
): ReferenceCounts {
  const observations = new Map<string, number>();
  const parameters = new Map<string, number>();
  const byId = new Map<string, DraftObservation>(
    draft.observations.map((observation) => [observation.id, observation]),
  );
  const pending: DraftObservation[] = [];
  const visit = (kind: "observation" | "parameter", id: string) => {
    const counts = kind === "observation" ? observations : parameters;
    const seen = counts.get(id) ?? 0;
    counts.set(id, seen + 1);
    const observation = byId.get(id);
    if (kind === "observation" && seen === 0 && observation !== undefined)
      pending.push(observation);
  };
  for (const rule of rules) collectRefs([rule.condition, rule.action], visit);
  // 被用到的观察点自己的引用只数一次（同一个指标被两条规则用，它的长度参数仍算一次）。
  while (pending.length > 0) {
    const { id: _id, ...fields } = pending.pop()!;
    collectRefs(fields, visit);
  }
  return { observations, parameters };
}

/**
 * 编辑前有人用、编辑后没人用的观察点与参数从草稿里删掉，但：
 * - 原本就没人用的不动，它们引用的观察点 / 参数也随之留下，免得留下指向已删项的引用；
 * - `keepParameters`（起草时定义里就有的参数）一律留着：运行配置按标题覆盖参数，脚本没声明的标题运行时报 `invalid_param`，
 *   删掉会让沿用旧运行配置的回测、换版本失败。要删走显式的 `removeParameter`。
 */
export function withoutNewOrphans(
  before: RuleDraft,
  after: RuleDraft,
  keepParameters: ReadonlySet<string>,
): RuleDraft {
  const was = referenceCounts(before);
  const now = referenceCounts(after);
  const observations = new Set(
    [...was.observations.keys()].filter((id) => !now.observations.has(id)),
  );
  const parameters = new Set(
    [...was.parameters.keys()].filter((id) => !now.parameters.has(id) && !keepParameters.has(id)),
  );
  let changed = true;
  while (changed) {
    changed = false;
    for (const { id, ...fields } of after.observations) {
      if (observations.has(id)) continue;
      collectRefs(fields, (kind, refId) => {
        const pending = kind === "observation" ? observations : parameters;
        if (pending.delete(refId)) changed = true;
      });
    }
  }
  if (observations.size === 0 && parameters.size === 0) return after;
  return {
    ...after,
    observations: after.observations.filter(({ id }) => !observations.has(id)),
    parameters: after.parameters.filter(({ id }) => !parameters.has(id)),
  };
}

/** 草稿里还有没有地方引用这个参数：规则，以及全部观察点（含没被规则用到的）。 */
export function parameterReferenced(draft: RuleDraft, parameterId: string): boolean {
  if (referenceCounts(draft).parameters.has(parameterId)) return true;
  let found = false;
  for (const { id: _id, ...fields } of draft.observations) {
    collectRefs(fields, (kind, refId) => {
      if (kind === "parameter" && refId === parameterId) found = true;
    });
  }
  return found;
}

/** ID 与参数标题的长度上限（结构化定义的 `Id`、`MAX_INPUT_TITLE_LENGTH`）。 */
const MAX_NAME_LENGTH = 64;

/** 列表里没被占用的名字：`base`，再按 `join` 追加序号 2、3……；超长时截掉 `base` 的尾部，留出序号的位置。 */
function freshName(base: string, taken: Iterable<string>, join: string): string {
  const used = new Set(taken);
  const named = (suffix: string) => `${base.slice(0, MAX_NAME_LENGTH - suffix.length)}${suffix}`;
  if (!used.has(named(""))) return named("");
  let number = 2;
  while (used.has(named(`${join}${number}`))) number += 1;
  return named(`${join}${number}`);
}

/** 没被占用的 ID：`base`、`base-2`、`base-3`…… */
export function freshId(base: string, taken: Iterable<string>): string {
  return freshName(base, taken, "-");
}

/** 参数标题去重：`title`、`title 2`、`title 3`……（标题是运行配置覆盖参数的键，不能重复）。 */
export function freshTitle(title: string, taken: Iterable<string>): string {
  return freshName(title, taken, " ");
}

/** 一组的规则（离场单管理组可能还不存在）。 */
export function groupRules(draft: RuleDraft, group: RuleGroup): readonly DraftAnyRule[] {
  return group === "entryExit" ? draft.rules.entryExit : (draft.rules.exitManagement ?? []);
}

/** 开仓动作用的 entry ID（加仓 / 减仓 / 平仓按它认仓位）；`exceptRuleId` 那条规则不算。 */
export function openedEntryIds(draft: RuleDraft, exceptRuleId?: string): string[] {
  return [
    ...new Set(
      draft.rules.entryExit.flatMap(({ id, action }) =>
        action?.kind === "open" && id !== exceptRuleId ? [action.entryId] : [],
      ),
    ),
  ];
}
