import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/$locale/bot_/activity-log")({
  head: () => ({ meta: [{ title: "Activity log | Sigla" }] }),
});
