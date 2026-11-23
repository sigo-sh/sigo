import type { SkillInContext } from "@sigla/agent-tooling";

/** 意图审计里记的形状（ADR-0307 §6.3）：id + 版本 + 信任。 */
export function skillsInContextAudit(items: readonly SkillInContext[]): {
  readonly skillId: string;
  readonly version: number;
  readonly trust: SkillInContext["trust"];
}[] {
  return items.map((item) => ({ skillId: item.skillId, version: item.version, trust: item.trust }));
}
