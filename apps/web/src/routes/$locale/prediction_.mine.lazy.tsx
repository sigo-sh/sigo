import { createLazyFileRoute } from "@tanstack/react-router";

import { MyPredictionsPage } from "@/pages/prediction/mine/MyPredictionsPage";

export const Route = createLazyFileRoute("/$locale/prediction_/mine")({
  component: MyPredictionsPage,
});
