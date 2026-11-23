/**
 * fetchPredictionSearch — Prediction 搜索 / 浏览结果的 Gamma ACL。
 *
 * 有 q 时使用 Polymarket 官方 `public-search`；无 q 时使用 Gamma keyset 事件列表，避免把 q 伪造为
 * 上游必填参数。两条路径都在这里归一化、筛选、排序并裁成同一条 BFF 线格式。
 */
import {
  filterPredictionSearchEvents,
  sortPredictionSearchEvents,
} from "../../../domain/calculators/browse/predictionSearch";
import type { PredictionEvent } from "../../../domain/entities/PredictionEvent";
import {
  DEFAULT_PREDICTION_SEARCH_SORT,
  DEFAULT_PREDICTION_SEARCH_STATUS,
  isPredictionSearchSort,
  isPredictionSearchStatus,
  type PredictionSearchSort,
  type PredictionSearchStatus,
} from "../../../domain/value-objects/predictionSearchQuery";
import { gammaClient } from "../client/gammaClient";
import { toGammaLocale, type GammaLocale } from "../client/gammaLocale";
import {
  SURFACE_UPSTREAM_TIMEOUT_MS,
  toSearchParams,
  type GammaQueryParams,
} from "../client/gammaQuery";
import type { EventsKeysetResponse, GammaEventDto } from "../map/gammaDto";
import {
  hasCompletePredictionEventMetrics,
  isPredictionEventMetricAvailable,
  mapGammaEvent,
} from "../map/mapGammaEvent";
import { annotateCanonicalOutcomes } from "./canonicalOutcomes";
import { shapeEventDto, type FacetSurfaceEventDto } from "./fetchFacetSurface";

const SEARCH_PAGE_LIMIT = 50;

interface PublicSearchResponse {
  readonly events?: readonly GammaEventDto[] | null;
  readonly pagination?: {
    readonly hasMore?: boolean;
    readonly totalResults?: number;
  };
}

/** 搜索结果线格式：复用浏览线格式，额外保留 event 评论数供结果行展示。 */
export type PredictionSearchEventDto = FacetSurfaceEventDto & {
  readonly commentCount?: number | null;
};

export interface PredictionSearchSurfaceResponse {
  readonly events: readonly PredictionSearchEventDto[];
  readonly total: number;
  readonly hasMore: boolean;
}

export interface FetchPredictionSearchOptions {
  readonly query?: string;
  readonly sort?: PredictionSearchSort;
  readonly status?: PredictionSearchStatus;
  readonly locale?: string;
  readonly signal?: AbortSignal;
}

interface UpstreamSort {
  readonly key: string;
  readonly ascending: boolean;
}

/** Gamma 的排序字段只在 ACL 出现，壳只认识 `trend/liq/…` 这组产品词汇。 */
const UPSTREAM_SORTS: Record<PredictionSearchSort, UpstreamSort> = {
  trend: { key: "volume24hr", ascending: false },
  liq: { key: "liquidity", ascending: false },
  vol: { key: "volume", ascending: false },
  new: { key: "createdAt", ascending: false },
  end: { key: "endDate", ascending: true },
  comp: { key: "competitive", ascending: false },
};

function normalizedSort(value: PredictionSearchSort | undefined): PredictionSearchSort {
  return value !== undefined && isPredictionSearchSort(value)
    ? value
    : DEFAULT_PREDICTION_SEARCH_SORT;
}

function normalizedStatus(value: PredictionSearchStatus | undefined): PredictionSearchStatus {
  return value !== undefined && isPredictionSearchStatus(value)
    ? value
    : DEFAULT_PREDICTION_SEARCH_STATUS;
}

function localizedSearchParams(params: GammaQueryParams, locale?: GammaLocale): URLSearchParams {
  const searchParams = toSearchParams(params);
  if (locale !== undefined) searchParams.set("locale", locale);
  return searchParams;
}

function shapeSearchEventDto(dto: GammaEventDto): PredictionSearchEventDto {
  return {
    ...shapeEventDto(dto),
    ...(dto.commentCount !== undefined ? { commentCount: dto.commentCount } : {}),
  };
}

/** Market 至少具备 identity + token 才能被 mapGammaEvent 还原成可交易盘口。 */
function hasUsablePredictionMarketData(markets: GammaEventDto["markets"]): boolean {
  return (
    markets?.some(
      (market) =>
        typeof market.id === "string" &&
        market.id !== "" &&
        typeof market.clobTokenIds === "string" &&
        market.clobTokenIds !== "",
    ) ?? false
  );
}

function hasCompletePredictionSearchData(event: GammaEventDto): boolean {
  return hasCompletePredictionEventMetrics(event) && hasUsablePredictionMarketData(event.markets);
}

/** 合并事件详情接口中的指标和 Market 字段，保留 public-search 的搜索语义和展示字段。 */
function mergeSearchEventDetails(
  events: readonly GammaEventDto[],
  detailsById: ReadonlyMap<string, GammaEventDto>,
): GammaEventDto[] {
  return events.map((event) => {
    const details = detailsById.get(event.id);
    if (details === undefined) return event;

    return {
      ...event,
      ...(isPredictionEventMetricAvailable(details.volume) ? { volume: details.volume } : {}),
      ...(isPredictionEventMetricAvailable(details.volume24hr)
        ? { volume24hr: details.volume24hr }
        : {}),
      ...(isPredictionEventMetricAvailable(details.liquidity)
        ? { liquidity: details.liquidity }
        : {}),
      ...(isPredictionEventMetricAvailable(details.commentCount)
        ? { commentCount: details.commentCount }
        : {}),
      ...(hasUsablePredictionMarketData(details.markets) ? { markets: details.markets } : {}),
    };
  });
}

/**
 * `public-search` 的 event 指标和 Market 字段在真实响应中可能缺失；按当前页 ID 一次性从 keyset
 * 事件接口补齐。补数失败时保留搜索骨架，让客户端以 `metricsAvailable=false` / 空 Market 显式降级，
 * 而不是伪造 `$0` 或无效盘口。
 */
async function hydrateSearchEventData(
  events: readonly GammaEventDto[],
  signal?: AbortSignal,
): Promise<GammaEventDto[]> {
  if (!events.some((event) => !hasCompletePredictionSearchData(event))) return [...events];

  const eventIds = [
    ...new Set(events.map((event) => event.id).filter((id) => /^\d+$/.test(id))),
  ].sort();
  if (eventIds.length === 0) return [...events];

  try {
    const body = await gammaClient
      .get("events/keyset", {
        searchParams: toSearchParams({ id: eventIds, limit: eventIds.length }),
        timeout: SURFACE_UPSTREAM_TIMEOUT_MS,
        ...(signal ? { signal } : {}),
      })
      .json<EventsKeysetResponse>();
    const detailsById = new Map<string, GammaEventDto>();
    for (const event of body.events ?? []) {
      if (event.id !== "") detailsById.set(event.id, event);
    }
    return mergeSearchEventDetails(events, detailsById);
  } catch (error) {
    if (signal?.aborted) throw error;
    console.warn("[PredictionSearch] event details hydration failed", {
      eventIds,
      error: error instanceof Error ? error.message : String(error),
    });
    return [...events];
  }
}

async function fetchPublicSearch(
  query: string,
  sort: PredictionSearchSort,
  status: PredictionSearchStatus,
  locale?: GammaLocale,
  signal?: AbortSignal,
): Promise<{ events: GammaEventDto[]; total: number; hasMore: boolean }> {
  const upstreamSort = UPSTREAM_SORTS[sort];
  const eventsStatus = status === "active" ? "active" : status === "resolved" ? "closed" : "all";
  const body = await gammaClient
    .get("public-search", {
      searchParams: localizedSearchParams(
        {
          q: query,
          cache: true,
          events_status: eventsStatus,
          limit_per_type: SEARCH_PAGE_LIMIT,
          page: 1,
          sort: upstreamSort.key,
          ascending: upstreamSort.ascending,
          search_tags: false,
          search_profiles: false,
          optimized: true,
        },
        locale,
      ),
      timeout: SURFACE_UPSTREAM_TIMEOUT_MS,
      ...(signal ? { signal } : {}),
    })
    .json<PublicSearchResponse>();
  const events = [...(body.events ?? [])];
  return {
    events,
    total:
      typeof body.pagination?.totalResults === "number"
        ? body.pagination.totalResults
        : events.length,
    hasMore: body.pagination?.hasMore ?? false,
  };
}

async function fetchEventBrowsePage(
  sort: PredictionSearchSort,
  status: PredictionSearchStatus,
  locale?: GammaLocale,
  signal?: AbortSignal,
): Promise<{ events: GammaEventDto[]; total: number; hasMore: boolean }> {
  const upstreamSort = UPSTREAM_SORTS[sort];
  const params: GammaQueryParams = {
    order: upstreamSort.key,
    ascending: upstreamSort.ascending,
    limit: 100,
    ...(status === "active" ? { closed: false } : {}),
    ...(status === "resolved" ? { closed: true } : {}),
  };

  const body = await gammaClient
    .get("events/keyset", {
      searchParams: localizedSearchParams(params, locale),
      timeout: SURFACE_UPSTREAM_TIMEOUT_MS,
      ...(signal ? { signal } : {}),
    })
    .json<EventsKeysetResponse>();
  const events = [...(body.events ?? [])];
  return {
    events,
    total: events.length,
    hasMore: body.next_cursor !== undefined && body.next_cursor !== null && body.next_cursor !== "",
  };
}

function mapSearchEvents(dtos: readonly GammaEventDto[]): {
  readonly events: PredictionEvent[];
  readonly rawById: ReadonlyMap<string, GammaEventDto>;
} {
  const rawById = new Map<string, GammaEventDto>();
  const events: PredictionEvent[] = [];
  for (const dto of dtos) {
    if (!dto.id || rawById.has(dto.id)) continue;
    const mapped = mapGammaEvent(dto);
    if (mapped === null) continue;
    rawById.set(dto.id, dto);
    events.push(mapped);
  }
  return { events, rawById };
}

export async function fetchPredictionSearch(
  options: FetchPredictionSearchOptions = {},
): Promise<PredictionSearchSurfaceResponse> {
  const query = options.query?.trim() ?? "";
  const sort = normalizedSort(options.sort);
  const status = normalizedStatus(options.status);
  const locale = toGammaLocale(options.locale);
  const upstream = query
    ? await fetchPublicSearch(query, sort, status, locale, options.signal)
    : await fetchEventBrowsePage(sort, status, locale, options.signal);
  const hydratedEvents = await hydrateSearchEventData(upstream.events, options.signal);
  // 英文基线 join（SIGLA-564）**在映射与裁线格式之前**：搜索结果同样会被上游本地化 `outcomes`，
  // 而 `rawById` 收的就是这里喂进去的那份 DTO（裁线格式从它取 `markets`）。
  const annotated = await annotateCanonicalOutcomes(hydratedEvents, locale, {
    ...(options.signal ? { signal: options.signal } : {}),
    timeoutMs: SURFACE_UPSTREAM_TIMEOUT_MS,
  });
  const { events: mapped, rawById } = mapSearchEvents(annotated);
  const filtered = filterPredictionSearchEvents(mapped, status);
  const sorted = sortPredictionSearchEvents(filtered, sort);
  const events = sorted.flatMap((event) => {
    const raw = rawById.get(event.id);
    return raw === undefined ? [] : [shapeSearchEventDto(raw)];
  });

  return {
    events,
    total: query ? upstream.total : events.length,
    hasMore: upstream.hasMore,
  };
}
