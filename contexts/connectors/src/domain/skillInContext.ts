import type { SkillInContext } from "@sigla/agent-tooling";

// 写意图随身的在场 skill（ADR-0307 §6.3）：由 bot 的 harness 算、经端口申报，本包只透传 / 落审计；形状是 `@sigla/agent-tooling` 的共享词表。

/** 意图审计里记的形状（ADR-0307 §6.3）：id + 版本 + 信任，不记正文。 */
export function skillsInContextAudit(items: readonly SkillInContext[]): {
  readonly skillId: string;
  readonly version: number;
  readonly trust: SkillInContext["trust"];
}[] {
  return items.map((item) => ({ skillId: item.skillId, version: item.version, trust: item.trust }));
}
