import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/$locale/bot_/connections_/$connectionId")({
  head: () => ({ meta: [{ title: "Connectors | Sigla" }] }),
});
