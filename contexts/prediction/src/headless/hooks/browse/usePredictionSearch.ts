import { queryOptions, useQuery } from "@tanstack/react-query";

import { usePlatformRuntime } from "@sigla/runtime-registry";
import type { ApiConfig } from "@sigla/shared-kernel";

import {
  DEFAULT_PREDICTION_SEARCH_SORT,
  DEFAULT_PREDICTION_SEARCH_STATUS,
  type PredictionSearchSort,
  type PredictionSearchStatus,
} from "../../../domain/value-objects/predictionSearchQuery";
import {
  fetchPredictionSearchApi,
  type PredictionSearchData,
} from "../../../infrastructure/api/fetchPredictionSearchApi";

export interface UsePredictionSearchOptions {
  readonly query?: string;
  readonly sort?: PredictionSearchSort;
  readonly status?: PredictionSearchStatus;
  readonly enabled?: boolean;
}

function predictionSearchQueryOptions(api: ApiConfig, options: UsePredictionSearchOptions) {
  const query = options.query?.trim() ?? "";
  const sort = options.sort ?? DEFAULT_PREDICTION_SEARCH_SORT;
  const status = options.status ?? DEFAULT_PREDICTION_SEARCH_STATUS;
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- api 是平台运行时注入的页面常量（API origin 页面生命周期内不变），不参与缓存身份
  return queryOptions<PredictionSearchData, Error>({
    queryKey: ["prediction", "search", query, sort, status],
    queryFn: ({ signal }) =>
      fetchPredictionSearchApi(api, {
        ...(query !== "" ? { query } : {}),
        sort,
        status,
        signal,
      }),
    enabled: options.enabled ?? true,
    staleTime: 30_000,
  });
}

/** 搜索输入预览与结果页共用同一个 query key，避免输入框和结果页各打一遍 BFF。 */
export function usePredictionSearch(options: UsePredictionSearchOptions = {}) {
  const { api } = usePlatformRuntime();
  return useQuery(predictionSearchQueryOptions(api, options));
}
