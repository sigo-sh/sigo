/**
 * fetchCryptoSurfaceEventsApi — 客户端**打自家 BFF** `/api/prediction/v1/crypto/events`（ADR-0084 D4）。
 *
 * = 通用脊柱 `fetchFacetSurfaceEventsApi` 的 crypto 实例：把 facet×type×offset 状态映射成请求参数、
 * 构好 URL 后委托脊柱打边缘缓存端点 + 复原领域态。**与 `fetchCryptoSurfaceCountsApi` 是刻意分开的两发**
 * ——计数不随 facet/offset 变，合在一起会把它的缓存条目按 facet 打散。
 */
import type { ApiConfig } from "@sigla/shared-kernel";

import { restoreEventsData, type FacetSurfaceEventsData } from "./fetchFacetSurfaceApi";
import { localeInput, predictionClient } from "./predictionContractClient";

export interface CryptoSurfaceEventsParams {
  /** 单选 facet slug；省略 / `all` = 不过滤。 */
  readonly facet?: string;
  /** market-type slug；省略 = 不过滤。 */
  readonly type?: string;
  /** 网格页起点（默认 0）。 */
  readonly offset?: number;
  readonly signal?: AbortSignal;
}

/** BFF 网格端点返回的**领域态**（`events` 已复原成 `PredictionEvent`；total/hasMore 透传）。 */
export type CryptoSurfaceEventsData = FacetSurfaceEventsData;

export async function fetchCryptoSurfaceEventsApi(
  api: ApiConfig,
  params: CryptoSurfaceEventsParams = {},
): Promise<CryptoSurfaceEventsData> {
  const { facet, type, offset, signal } = params;
  // 空值不进请求（少一组缓存键变体）。
  const body = await predictionClient(api).cryptoSurfaceEvents(
    {
      ...(facet !== undefined && facet !== "" ? { facet } : {}),
      ...(type !== undefined && type !== "" ? { type } : {}),
      ...(offset !== undefined && offset > 0 ? { offset: String(offset) } : {}),
      ...localeInput(),
    },
    signal ? { signal } : {},
  );
  return restoreEventsData(body);
}
