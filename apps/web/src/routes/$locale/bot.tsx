import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/$locale/bot")({
  head: () => ({ meta: [{ title: "Bot | Sigla" }] }),
});
