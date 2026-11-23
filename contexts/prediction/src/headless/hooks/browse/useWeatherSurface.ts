/**
 * useWeatherSurface — weather bespoke surface 的读 hook（票 02，票 15 改全量形态）。
 *
 * 打 `/api/prediction/v1/weather/events` 取**整份并集工作集**（不带任何参），facet 过滤与侧栏 10 档计数
 * 由调用方本地 `projectWeatherSurface` 一次算出。
 *
 * 🔴 **queryKey 里没有 facet，这是刻意的、也是本 hook 的全部要点**（票 15）：
 * - facet 进 key ⇒ 切档换 key ⇒ `data` 变 `undefined` ⇒ 侧栏 11 个计数集体闪成 `—`。这是结构性后果，
 *   不是加载态文案问题，也不该用 `keepPreviousData` 之类兜布掩盖。
 * - 单键还让边缘缓存命中率结构性最高（此前 11 个 facet 各一个键 × TTL 60s ⇒ 常态 MISS 1.8~3.5s）。
 *
 * 平台中立 headless（零 JSX / 零 web 栈）。weather 按日轮 cadence（daily-temperature 每日一轮），
 * 客户端 staleTime 放宽到 60s（比 crypto 5M 的 45s 宽——数据变化慢，无需频繁重取）。
 */
import { usePlatformRuntime } from "@sigla/runtime-registry";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import {
  fetchWeatherSurfaceFullSetApi,
  type WeatherSurfaceFullSetData,
} from "../../../infrastructure/api/fetchWeatherSurfaceApi";
import { predictionApiLocale } from "../../../infrastructure/api/predictionApiLocale";
import { useTagFacetSurface } from "./useTagFacetSurface";

export function useWeatherSurface(demand: MarketDataDemand) {
  const locale = predictionApiLocale.get();
  const { api } = usePlatformRuntime();
  return useTagFacetSurface<WeatherSurfaceFullSetData>({
    queryKey: ["prediction", "weather-surface", locale ?? null],
    fetch: ({ signal }) => fetchWeatherSurfaceFullSetApi(api, signal),
    staleTime: 60_000,
    demand,
  });
}
