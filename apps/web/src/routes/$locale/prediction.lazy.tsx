import { createLazyFileRoute } from "@tanstack/react-router";

import { PredictionPage } from "@/pages/prediction/browse/PredictionPage";

export const Route = createLazyFileRoute("/$locale/prediction")({
  component: PredictionPage,
});
