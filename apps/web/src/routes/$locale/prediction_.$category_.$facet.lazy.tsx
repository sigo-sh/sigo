import { createLazyFileRoute } from "@tanstack/react-router";

import { PredictionFacetRoutePage } from "@/pages/prediction/browse/PredictionFacetRoutePage";

export const Route = createLazyFileRoute("/$locale/prediction_/$category_/$facet")({
  component: PredictionFacetRoutePage,
});
