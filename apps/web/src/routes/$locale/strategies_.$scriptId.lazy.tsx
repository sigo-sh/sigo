import { createLazyFileRoute } from "@tanstack/react-router";

import { StrategyPage } from "@/pages/strategies/detail/StrategyPage";

export const Route = createLazyFileRoute("/$locale/strategies_/$scriptId")({
  component: StrategyPage,
});
