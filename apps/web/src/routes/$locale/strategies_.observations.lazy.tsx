import { createLazyFileRoute } from "@tanstack/react-router";

import { ObservationsPage } from "@/pages/strategies/observations/ObservationsPage";

export const Route = createLazyFileRoute("/$locale/strategies_/observations")({
  component: ObservationsPage,
});
