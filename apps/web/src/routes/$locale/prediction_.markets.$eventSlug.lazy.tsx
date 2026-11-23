import { createLazyFileRoute } from "@tanstack/react-router";

import { PredictionDetailRoutePage } from "@/pages/prediction/detail/PredictionDetailRoutePage";

export const Route = createLazyFileRoute("/$locale/prediction_/markets/$eventSlug")({
  component: PredictionDetailRoutePage,
});
