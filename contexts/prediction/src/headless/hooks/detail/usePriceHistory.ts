/**
 * usePriceHistory — 一个 token（clobTokenId）的概率历史读 hook（React Query 包 CLOB `GET /prices-history`）。
 *
 * 平台中立 headless。返回归一化 `PricePoint[]`（时间框切换 = 换 `interval` → 新 queryKey 重取）。
 * 全公共免鉴权、零身份。
 *
 * 多条腿走 `usePriceHistories`（批量面 `POST /batch-prices-history`，一发拿全）。两者**不共享缓存**
 * （key 形状不同：per-token vs 腿集合）——那是换「N→1 请求」的已知代价，见该 hook 注释。
 */
import { useQuery } from "@tanstack/react-query";

import type { PricePoint } from "../../../domain/entities/PricePoint";
import { fetchPriceHistory } from "../../../infrastructure/clob/fetchPriceHistory";
import type { PriceHistoryRange } from "../../../infrastructure/clob/priceHistoryQuery";

/** 与 `usePriceHistories` 同节奏（同一个上游端点；**不再跟 `useTrendingEvents`**，见那边的注释）。 */
const STALE_MS = 30_000;

/**
 * `range` 两说（互斥，见 `PriceHistoryRange`）：`{ interval }` 看正在跑的盘、
 * `{ startTs, endTs }` 回看一个已经收了的窗——**已结算窗只能用后者**，`interval` 的终点恒是当下。
 * 换 range = 换 queryKey ⇒ 自动重取。
 */
export function usePriceHistory(market: string, range: PriceHistoryRange) {
  return useQuery<PricePoint[]>({
    queryKey: ["prediction", "priceHistory", market, range],
    queryFn: ({ signal }) => fetchPriceHistory({ market, range, signal }),
    staleTime: STALE_MS,
  });
}
