import { createLazyFileRoute } from "@tanstack/react-router";

import { ConnectionsPage } from "@/pages/bot/settings/connections/ConnectionsPage";

export const Route = createLazyFileRoute("/$locale/bot_/connections")({
  component: ConnectionsPage,
});
