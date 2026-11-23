import type { ReactElement } from "react";
import { useParams } from "@tanstack/react-router";

import { isPredictionCategoryKey } from "@sigla/prediction/shell";

import { PredictionPage } from "./PredictionPage";

export function PredictionFacetRoutePage(): ReactElement {
  const { category, facet } = useParams({ from: "/$locale/prediction_/$category_/$facet" });
  return (
    <PredictionPage
      category={isPredictionCategoryKey(category) ? category : undefined}
      facet={facet}
    />
  );
}
