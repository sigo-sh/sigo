/**
 * Weather surface API client —— 客户端**打自家 BFF** `/api/prediction/v1/weather/events`（票 15；非直连 gamma）。
 *
 * = 通用 facet API client 的 weather 实例：打边缘缓存端点 + 复原领域态。
 */
import type { ApiConfig } from "@sigla/shared-kernel";

import { restoreFullSetData, type FacetSurfaceFullSetData } from "./fetchFacetSurfaceApi";
import { localeInput, predictionClient } from "./predictionContractClient";

/** BFF 全量端点返回的**领域态**（`events` 已复原成 `PredictionEvent`；无计数、无翻页元信息）。 */
export type WeatherSurfaceFullSetData = FacetSurfaceFullSetData;

/**
 * 打 `/api/prediction/v1/weather/events`（票 15）—— **不带任何 query 参**，取整份并集工作集。
 *
 * facet 过滤与侧栏 10 档计数都由调用方本地 `projectWeatherSurface` 算 ⇒ 切档零请求、计数不闪。
 * 🔴 **别给它加参数**：多一个参就多一维缓存键，本形态的全部收益（全站一个键 + 切档零请求）当场归零。
 */
export async function fetchWeatherSurfaceFullSetApi(
  api: ApiConfig,
  signal?: AbortSignal,
): Promise<WeatherSurfaceFullSetData> {
  const body = await predictionClient(api).weatherSurfaceEvents(
    localeInput(),
    signal ? { signal } : {},
  );
  return restoreFullSetData(body);
}
