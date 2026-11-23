import { createLazyFileRoute } from "@tanstack/react-router";

import { ActionHistoryPage } from "@/pages/earn/staking/history/ActionHistoryPage";

export const Route = createLazyFileRoute("/$locale/staking_/actionHistory")({
  component: ActionHistoryPage,
});
