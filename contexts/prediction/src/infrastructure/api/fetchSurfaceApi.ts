/**
 * fetchSurfaceApi — 客户端**打自家 BFF** `/api/prediction/v1/<key>[/events|/counts]`（ADR-0077 D2；非直连 gamma）。
 *
 * = 通用脊柱 `fetchFacetSurfaceApi`（ADR-0075 D1）按 registry key 参数化的**统一实例**——取代 tech/culture 那两套
 * twin。把 facet 状态映射成请求参数、按 key 构好 URL 后委托脊柱打边缘缓存端点 + 复原领域态。纯浏览面无
 * crypto 的 `type` 维。
 *
 * **九个面同一形态**（ADR-0084 D7/D8；票 10 起 `full-scan` 与 `isNarrowSurface` 分派已退役）：**两个端点**
 * ——`/events`（随 facet 变）+ `/counts`（**不随 facet 变** ⇒ 切档全站共享边缘缓存、不重打）。
 *
 * 旧合并端点 `/api/prediction/v1/<key>` 已退役；调用方只走上面两个 canonical endpoints。
 */
import type { ApiConfig } from "@sigla/shared-kernel";

import type { SurfaceKey } from "../../domain/calculators/browse/predictionSurfaceRegistry";
import {
  restoreCountsData,
  restoreEventsData,
  type FacetSurfaceCountsData,
  type FacetSurfaceEventsData,
} from "./fetchFacetSurfaceApi";
import { predictionApiLocale } from "./predictionApiLocale";
import { localeInput, predictionClient } from "./predictionContractClient";

export interface SurfaceParams {
  /** 单选 facet slug（子分类）；省略 / `all` = 不过滤。 */
  readonly facet?: string;
  /** 网格页起点（默认 0）。 */
  readonly offset?: number;
  readonly signal?: AbortSignal;
}

/** 网格端点返回的领域态（`total`/`hasMore` 是翻页元信息，不是侧栏计数）。 */
export type SurfaceEventsData = FacetSurfaceEventsData;

/** 计数端点返回的领域态（只有侧栏全档计数）。 */
export type SurfaceCountsData = FacetSurfaceCountsData;

/**
 * 网格 / 计数两条查询的 **React Query key**（与下面两个 fetcher 同文件，因为它们共守同一条不变量）：
 * 两把不同的 key，且**计数那把不含 facet** ⇒ 切 facet 只重打网格，侧栏直接命中缓存。
 */
export function surfaceQueryKeys(
  key: SurfaceKey,
  facet?: string,
): { readonly events: readonly unknown[]; readonly counts: readonly unknown[] } {
  const locale = predictionApiLocale.get();
  return {
    events: ["prediction", "surface-events", key, locale ?? null, facet ?? null],
    counts: ["prediction", "surface-counts", key],
  };
}

/** 网格页：打 `/api/prediction/v1/<key>/events?facet=&offset=`。 */
export async function fetchSurfaceEventsApi(
  api: ApiConfig,
  key: SurfaceKey,
  params: SurfaceParams = {},
): Promise<SurfaceEventsData> {
  const { signal, facet, offset } = params;
  // 空值不进请求（少一组缓存键变体）。
  const body = await predictionClient(api).surfaceEvents(
    {
      key,
      ...(facet !== undefined && facet !== "" ? { facet } : {}),
      ...(offset !== undefined && offset > 0 ? { offset: String(offset) } : {}),
      ...localeInput(),
    },
    signal ? { signal } : {},
  );
  return restoreEventsData(body);
}

/**
 * 侧栏全档计数：打 `/api/prediction/v1/<key>/counts`。**URL 不带任何 query 参**——计数是全档真值，
 * 不随侧栏选中项或翻页变（端点本身也刻意不认，见 `predictionRoutes`）⇒ 切 facet 直接命中缓存。
 */
export async function fetchSurfaceCountsApi(
  api: ApiConfig,
  key: SurfaceKey,
  // 参数不是 `SurfaceParams`：`facet`/`offset` 一个都不收，收了就会有人往 URL 里加维（缓存收益当场归零）。
  params: { readonly signal?: AbortSignal } = {},
): Promise<SurfaceCountsData> {
  const body = await predictionClient(api).surfaceCounts(
    { key },
    params.signal ? { signal: params.signal } : {},
  );
  return restoreCountsData(body);
}
