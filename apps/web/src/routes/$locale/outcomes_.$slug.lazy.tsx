import { createLazyFileRoute } from "@tanstack/react-router";

import { OutcomeDetailRoutePage } from "@/pages/trade/outcome/OutcomeDetailRoutePage";

export const Route = createLazyFileRoute("/$locale/outcomes_/$slug")({
  component: OutcomeDetailRoutePage,
});
