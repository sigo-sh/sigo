import { createLazyFileRoute } from "@tanstack/react-router";

import { MarketsPage } from "@/pages/markets/MarketsPage";

export const Route = createLazyFileRoute("/$locale/markets")({
  component: MarketsPage,
});
