import { createLazyFileRoute } from "@tanstack/react-router";

import { BacktestPage } from "@/pages/strategies/backtest/BacktestPage";

export const Route = createLazyFileRoute("/$locale/strategies_/$scriptId_/backtest")({
  component: BacktestPage,
});
