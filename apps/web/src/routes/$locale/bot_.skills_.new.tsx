import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/$locale/bot_/skills_/new")({
  head: () => ({ meta: [{ title: "New skill | Sigla" }] }),
});
