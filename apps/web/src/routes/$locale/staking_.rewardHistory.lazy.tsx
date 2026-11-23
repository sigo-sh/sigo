import { createLazyFileRoute } from "@tanstack/react-router";

import { RewardHistoryPage } from "@/pages/earn/staking/history/RewardHistoryPage";

export const Route = createLazyFileRoute("/$locale/staking_/rewardHistory")({
  component: RewardHistoryPage,
});
