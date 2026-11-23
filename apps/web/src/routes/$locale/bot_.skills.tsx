import { createFileRoute } from "@tanstack/react-router";

/** `?bot=<id>`：只看对这个 bot 可见的 skill（bot 编辑入口「Skills · N available」跳过来，ADR-0307 §11）。 */
export interface SkillsSearch {
  readonly bot?: string;
}

export const Route = createFileRoute("/$locale/bot_/skills")({
  validateSearch: (search: Record<string, unknown>): SkillsSearch =>
    typeof search["bot"] === "string" && search["bot"] !== "" ? { bot: search["bot"] } : {},
  head: () => ({ meta: [{ title: "Skills | Sigla" }] }),
});
