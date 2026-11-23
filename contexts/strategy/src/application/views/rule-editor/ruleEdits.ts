/**
 * 规则一级的编辑（SIG-210 / SIG-212）：开关、改名、组内排序、增删。规则 ID 在两组之间唯一（问题只带 `ruleId`），所以按 ID
 * 找规则不必带组。
 */
import type {
  DraftAnyRule,
  DraftEntryExitRule,
  DraftExitManagementRule,
  RuleDraft,
  RuleGroup,
} from "./draft";
import { groupRules, rulesOf } from "./references";

export type RuleEdit =
  | { readonly type: "toggleRule"; readonly ruleId: string; readonly enabled: boolean }
  /** 名字留空即去掉名字（壳显示「规则 N」之类的占位）。 */
  | { readonly type: "renameRule"; readonly ruleId: string; readonly name: string }
  /** 组内拖动排序：移到组内第 `toIndex` 位（越界按两端算）。 */
  | { readonly type: "moveRule"; readonly ruleId: string; readonly toIndex: number }
  /** 新加一条空规则（没有条件、没选动作）：插在组内第 `at` 位，缺省排最后。 */
  | { readonly type: "addRule"; readonly group: RuleGroup; readonly at?: number }
  | { readonly type: "removeRule"; readonly ruleId: string };

export function groupOf(draft: RuleDraft, ruleId: string): RuleGroup | null {
  return rulesOf(draft).find(([, rule]) => rule.id === ruleId)?.[0] ?? null;
}

function withGroup<Rule extends DraftAnyRule>(
  draft: RuleDraft,
  group: RuleGroup,
  rules: readonly Rule[],
): RuleDraft {
  return { ...draft, rules: { ...draft.rules, [group]: rules } };
}

/** 按 ID 改一条规则；找不到原样返回（reducer 据此判定没有改动）。 */
export function updateRule(
  draft: RuleDraft,
  ruleId: string,
  update: (rule: DraftAnyRule, group: RuleGroup) => DraftAnyRule,
): RuleDraft {
  const group = groupOf(draft, ruleId);
  if (group === null) return draft;
  return withGroup(
    draft,
    group,
    groupRules(draft, group).map((rule) => (rule.id === ruleId ? update(rule, group) : rule)),
  );
}

function clamp(index: number, length: number): number {
  return Math.min(Math.max(Math.trunc(index), 0), length);
}

export function applyRuleEdit(draft: RuleDraft, edit: RuleEdit): RuleDraft {
  switch (edit.type) {
    case "toggleRule":
      return updateRule(draft, edit.ruleId, ({ enabled: _enabled, ...rule }) =>
        edit.enabled ? rule : { ...rule, enabled: false },
      );
    case "renameRule": {
      const name = edit.name.trim();
      return updateRule(draft, edit.ruleId, ({ name: _name, ...rule }) =>
        name === "" ? rule : { ...rule, name },
      );
    }
    case "moveRule": {
      const group = groupOf(draft, edit.ruleId);
      if (group === null) return draft;
      const rules = groupRules(draft, group);
      const rule = rules.find(({ id }) => id === edit.ruleId)!;
      const rest = rules.filter(({ id }) => id !== edit.ruleId);
      const at = clamp(edit.toIndex, rest.length);
      return withGroup(draft, group, [...rest.slice(0, at), rule, ...rest.slice(at)]);
    }
    case "addRule": {
      const taken = new Set(rulesOf(draft).map(([, rule]) => rule.id));
      let number = 1;
      while (taken.has(`rule-${number}`)) number += 1;
      const id = `rule-${number}`;
      const rule: DraftEntryExitRule & DraftExitManagementRule = {
        id,
        condition: { kind: "and", conditions: [] },
        action: null,
      };
      const rules = groupRules(draft, edit.group);
      const at = clamp(edit.at ?? rules.length, rules.length);
      return withGroup(draft, edit.group, [...rules.slice(0, at), rule, ...rules.slice(at)]);
    }
    case "removeRule": {
      const group = groupOf(draft, edit.ruleId);
      if (group === null) return draft;
      return withGroup(
        draft,
        group,
        groupRules(draft, group).filter(({ id }) => id !== edit.ruleId),
      );
    }
  }
}
