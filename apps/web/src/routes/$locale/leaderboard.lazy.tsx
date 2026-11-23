import { createLazyFileRoute } from "@tanstack/react-router";

import { LeaderboardPage } from "@/pages/leaderboard/LeaderboardPage";

export const Route = createLazyFileRoute("/$locale/leaderboard")({
  component: LeaderboardPage,
});
