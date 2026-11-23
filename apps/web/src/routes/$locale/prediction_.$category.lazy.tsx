import { createLazyFileRoute } from "@tanstack/react-router";

import { PredictionCategoryRoutePage } from "@/pages/prediction/browse/PredictionCategoryRoutePage";

export const Route = createLazyFileRoute("/$locale/prediction_/$category")({
  component: PredictionCategoryRoutePage,
});
