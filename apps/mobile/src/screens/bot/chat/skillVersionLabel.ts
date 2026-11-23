import type { SkillVersionLookup } from "@sigla/skills";
import { SKILL_MENTION_REMOVED } from "@sigla/skills/shell";

/** 版本的展示名：取到用标题（没有用 name）；已删 / 被裁剪用占位；还在取 / 没有会话退回 id。 */
export function skillVersionLabel(
  lookup: SkillVersionLookup | undefined,
  fallback: string,
): string {
  if (lookup === "removed") return SKILL_MENTION_REMOVED;
  return lookup === undefined ? fallback : (lookup.title ?? lookup.name);
}
