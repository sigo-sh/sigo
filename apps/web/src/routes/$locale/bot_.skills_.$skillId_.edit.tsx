import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/$locale/bot_/skills_/$skillId_/edit")({
  head: () => ({ meta: [{ title: "Edit skill | Sigla" }] }),
});
