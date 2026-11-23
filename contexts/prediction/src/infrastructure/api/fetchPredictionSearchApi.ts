/**
 * Prediction 搜索 BFF 客户端：把 URL 参数留在 API 边界，返回已复原的 `PredictionEvent[]`。
 */
import type { ApiConfig } from "@sigla/shared-kernel";

import type { PredictionEvent } from "../../domain/entities/PredictionEvent";
import type {
  PredictionSearchSort,
  PredictionSearchStatus,
} from "../../domain/value-objects/predictionSearchQuery";
import { mapEvents } from "./fetchFacetSurfaceApi";
import { localeInput, predictionClient } from "./predictionContractClient";

export interface PredictionSearchData {
  readonly events: readonly PredictionEvent[];
  readonly total: number;
  readonly hasMore: boolean;
}

export interface FetchPredictionSearchApiOptions {
  readonly query?: string;
  readonly sort?: PredictionSearchSort;
  readonly status?: PredictionSearchStatus;
  readonly signal?: AbortSignal;
}

export function fetchPredictionSearchApi(
  api: ApiConfig,
  options: FetchPredictionSearchApiOptions = {},
): Promise<PredictionSearchData> {
  const query = options.query?.trim() ?? "";
  return predictionClient(api)
    .predictionSearch(
      {
        ...(query !== "" ? { q: query } : {}),
        ...(options.sort !== undefined ? { sort: options.sort } : {}),
        ...(options.status !== undefined ? { status: options.status } : {}),
        ...localeInput(),
      },
      options.signal ? { signal: options.signal } : {},
    )
    .then((body) => ({
      events: mapEvents(body.events),
      total: body.total,
      hasMore: body.hasMore,
    }));
}
