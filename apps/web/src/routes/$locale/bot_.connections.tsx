import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/$locale/bot_/connections")({
  head: () => ({ meta: [{ title: "Connectors | Sigla" }] }),
});
