import type { StructuredStrategyDefinition } from "./definition";

/**
 * 规则的显示名（2026-11-23 策略稿裁决 #11）：部署 Events 的「Rule alert」行按事件里的 `ruleId` 找规则名，两组规则都找。
 * 纯代码版本、规则没起名或找不到（规则在后来的版本里删了）为 null，壳只写「Rule alert」。
 */
export function ruleNameOf(
  definition: StructuredStrategyDefinition | undefined,
  ruleId: string,
): string | null {
  if (definition === undefined) return null;
  const rules = [...definition.rules.entryExit, ...(definition.rules.exitManagement ?? [])];
  return rules.find((rule) => rule.id === ruleId)?.name ?? null;
}
