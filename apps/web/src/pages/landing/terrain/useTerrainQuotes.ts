/**
 * 首页山脊标签的 perp 报价取数：HL `/info` 的 `metaAndAssetCtxs`，~3s 轮询。
 *
 * 🔴 **HTTP 轮询而不是 WS**（ADR-0098 D9）：一条 `allMids` 订阅要把
 * `HyperliquidTransport` 及其 refcount fan-out 整套拖进 landing chunk，而这是一张营销页——
 * 四条报价的新鲜度值不了那个包体。轮询走 SDK 的 `HttpTransport`（HL 链路必经 SDK，ADR-0011），
 * 不裸 `fetch`。
 */
import { useQuery } from "@tanstack/react-query";

import { appNetwork } from "@/platform/shell/env";

import { quotesInfoClient } from "./quotesInfoClient";
import { projectTerrainQuotes, type TerrainQuote } from "./terrainQuotes";

/** 轮询周期。标签要像「实时」——太慢就是在骗人，太快只是白烧 rate limit。 */
const POLL_INTERVAL_MS = 3_000;

export function useTerrainQuotes() {
  return useQuery<TerrainQuote[]>({
    queryKey: ["landing", "terrain", "quotes", appNetwork],
    queryFn: async () => {
      const [meta, assetCtxs] = await quotesInfoClient.metaAndAssetCtxs();
      return projectTerrainQuotes(meta.universe, assetCtxs);
    },
    // staleTime 与 refetchInterval 同值：比轮询更密的重取（remount / 窗口聚焦）拿到的是同一批报价。
    staleTime: POLL_INTERVAL_MS,
    refetchInterval: POLL_INTERVAL_MS,
    // 营销页不该因为一次抖动就把整块行情抹掉；失败保留上一批，彻底取不到才走空态。
    retry: 2,
  });
}
