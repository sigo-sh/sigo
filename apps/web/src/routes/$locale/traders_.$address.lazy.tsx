import { createLazyFileRoute } from "@tanstack/react-router";

import { TraderPage } from "@/pages/traders/TraderPage";

export const Route = createLazyFileRoute("/$locale/traders_/$address")({
  component: TraderPage,
});
