import { useParams } from "@tanstack/react-router";

import { PredictionDetailPage } from "./PredictionDetailPage";

export function PredictionDetailRoutePage(): React.ReactElement {
  const { eventSlug } = useParams({ from: "/$locale/prediction_/markets/$eventSlug" });
  return <PredictionDetailPage eventSlug={decodeURIComponent(eventSlug)} />;
}
