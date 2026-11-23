import { createLazyFileRoute } from "@tanstack/react-router";

import { MarketGroupPage } from "@/pages/messages/group/MarketGroupPage";

export const Route = createLazyFileRoute("/$locale/groups_/market/$market")({
  component: MarketGroupPage,
});
