import type { ReactElement } from "react";
import { useParams } from "@tanstack/react-router";

import { isPredictionCategoryKey } from "@sigla/prediction/shell";

import { PredictionPage } from "./PredictionPage";

export function PredictionCategoryRoutePage(): ReactElement {
  const { category } = useParams({ from: "/$locale/prediction_/$category" });
  return <PredictionPage category={isPredictionCategoryKey(category) ? category : undefined} />;
}
