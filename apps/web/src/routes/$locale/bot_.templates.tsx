import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/$locale/bot_/templates")({
  head: () => ({ meta: [{ title: "Bot templates | Sigla" }] }),
});
