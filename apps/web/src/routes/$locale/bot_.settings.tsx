import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/$locale/bot_/settings")({
  head: () => ({ meta: [{ title: "Bot settings | Sigla" }] }),
});
