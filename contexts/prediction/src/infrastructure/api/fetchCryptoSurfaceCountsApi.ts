/**
 * fetchCryptoSurfaceCountsApi — 客户端**打自家 BFF** `/api/prediction/v1/crypto/counts`（ADR-0084 D4）。
 *
 * 🔴 **只带 `type` 一个参**：侧栏计数是全档真值，不随选中的 facet 或翻页变（`projectCryptoSurface`
 * 先按 type 预过滤再算全档）。往这里加 facet = 缓存条目按 facet 打散，拆端点的收益当场归零。
 */
import type { ApiConfig } from "@sigla/shared-kernel";

import { restoreCountsData, type FacetSurfaceCountsData } from "./fetchFacetSurfaceApi";
import { predictionClient } from "./predictionContractClient";

export interface CryptoSurfaceCountsParams {
  /** market-type slug；省略 = 不过滤（计数是**唯一**随它联动的维）。 */
  readonly type?: string;
  readonly signal?: AbortSignal;
}

/** BFF 计数端点返回的领域态（侧栏全档计数 `{ all, [facetSlug]: n }`）。 */
export type CryptoSurfaceCountsData = FacetSurfaceCountsData;

export async function fetchCryptoSurfaceCountsApi(
  api: ApiConfig,
  params: CryptoSurfaceCountsParams = {},
): Promise<CryptoSurfaceCountsData> {
  const { type, signal } = params;
  const body = await predictionClient(api).cryptoSurfaceCounts(
    type !== undefined && type !== "" ? { type } : {},
    signal ? { signal } : {},
  );
  return restoreCountsData(body);
}
