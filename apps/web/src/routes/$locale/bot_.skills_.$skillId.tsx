import { createFileRoute } from "@tanstack/react-router";

/** `?tab=history`：直接打开 History tab（自写回执的「Changed since · View history」跳过来，SIGLA-2489）。 */
export interface SkillDetailSearch {
  readonly tab?: "history";
}

export const Route = createFileRoute("/$locale/bot_/skills_/$skillId")({
  validateSearch: (search: Record<string, unknown>): SkillDetailSearch =>
    search["tab"] === "history" ? { tab: "history" } : {},
  head: () => ({ meta: [{ title: "Skill | Sigla" }] }),
});
