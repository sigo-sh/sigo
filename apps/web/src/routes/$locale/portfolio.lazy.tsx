import { createLazyFileRoute } from "@tanstack/react-router";

import { PortfolioRoutePage } from "@/pages/portfolio/PortfolioRoutePage";

export const Route = createLazyFileRoute("/$locale/portfolio")({
  component: PortfolioRoutePage,
});
