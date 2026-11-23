/**
 * facet-surface API client —— 客户端**打自家 BFF** 的通用脊柱（ADR-0075 D1；各浏览面复用）。
 *
 * 与 `infrastructure/gamma/fetchFacetSurface`（服务端聚合、跑边缘/dev 中间件）对偶：那个直连 gamma 翻页聚合、
 * 这个把 BFF 返回的 `events`（线格式子集）经 `mapGammaEvent` 复原成领域 `PredictionEvent`。
 * 请求本身走 `predictionContractClient`（描述符派生，ADR-0319）；各实例负责把自己的 facet 状态映射成入参 + 命名自己的返回类型别名。
 */
import type { PredictionEvent } from "../../domain/entities/PredictionEvent";
import type { FacetSurfaceEventDto } from "../gamma/fetch/fetchFacetSurface";
import { mapGammaEvent } from "../gamma/map/mapGammaEvent";

/** **网格端点**返回的领域态（ADR-0084 D4；`total`/`hasMore` 是翻页元信息，不是侧栏计数）。 */
export interface FacetSurfaceEventsData {
  readonly events: readonly PredictionEvent[];
  readonly total: number;
  readonly hasMore: boolean;
}

/** **计数端点**返回的领域态（ADR-0084 D4；只随 `type` 变，故它的 query key 里不许有 facet）。 */
export interface FacetSurfaceCountsData {
  readonly facets: Readonly<Record<string, number>>;
}

/**
 * **全量端点**返回的领域态（票 15）：整份工作集，无计数、无翻页元信息。
 * 调用方本地投影一次即得计数 + 当前档网格 ⇒ 它的 query key 里**不许有 facet**（有了就白丢缓存、
 * 侧栏计数也会跟着闪——这正是本形态要根治的）。
 */
export interface FacetSurfaceFullSetData {
  readonly events: readonly PredictionEvent[];
  readonly total: number;
}

/**
 * 线格式 → 领域态（丢弃 map 不出的条目）。**导出给同目录的其它 BFF 实例复用**
 * （`fetchTrendingApi`）——线格式只有一套，复原路径也只该有一条。
 */
export function mapEvents(dtos: readonly FacetSurfaceEventDto[]): PredictionEvent[] {
  const events: PredictionEvent[] = [];
  for (const dto of dtos) {
    const mapped = mapGammaEvent(dto);
    if (mapped) events.push(mapped);
  }
  return events;
}

/** **网格端点**响应 → 领域态（ADR-0084 D4）。契约客户端已按 `@sigla/prediction/contract` 解析过线格式。 */
export function restoreEventsData(body: {
  readonly events: readonly FacetSurfaceEventDto[];
  readonly total: number;
  readonly hasMore: boolean;
}): FacetSurfaceEventsData {
  return { events: mapEvents(body.events), total: body.total, hasMore: body.hasMore };
}

/** **全量端点**响应 → 整份工作集的领域态（票 15）。 */
export function restoreFullSetData(body: {
  readonly events: readonly FacetSurfaceEventDto[];
  readonly total: number;
}): FacetSurfaceFullSetData {
  return { events: mapEvents(body.events), total: body.total };
}

/** **计数端点**响应 → 侧栏全档计数（ADR-0084 D4；无事件、无翻页元信息）。 */
export function restoreCountsData(body: {
  readonly facets: Readonly<Record<string, number>>;
}): FacetSurfaceCountsData {
  return { facets: body.facets };
}
