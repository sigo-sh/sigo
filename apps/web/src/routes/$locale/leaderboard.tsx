import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/$locale/leaderboard")({
  head: () => ({ meta: [{ title: "Leaderboard | Sigla" }] }),
});
