/**
 * 山脊标签的**行情客户端岛**：landing 走在 `AppRoot` 之外（ADR-0098），壳里没有
 * `QueryClientProvider`，行情要用 React Query 就得自己带一个（刻意不复用 `@/boot/queryClient`，
 * 那是整个 app 的缓存单例，import 它等于把壳的启动期接线拖进营销页）。
 *
 * 🔴 与 canvas 岛分开拆包：本岛要 `@sigla/shared-kernel` 根（BigNumber + HL SDK）+ React Query，
 * 体积是 canvas 渲染器的十几倍；合在一个 chunk 里 canvas 首帧就得陪它一起等。
 * 标签经 `labelsRef` 交给 canvas——canvas 每帧读 ref，报价更新不触发它重渲染。
 */
import { useEffect, useState, type RefObject } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { TerrainLabel } from "./terrainRenderer";
import { useTerrainLabels } from "./useTerrainLabels";

interface TerrainQuotesIslandProps {
  readonly labelsRef: RefObject<readonly (TerrainLabel | undefined)[]>;
}

export function TerrainQuotesIsland({ labelsRef }: TerrainQuotesIslandProps) {
  const [queryClient] = useState(() => new QueryClient());

  return (
    <QueryClientProvider client={queryClient}>
      <TerrainQuotesFeed labelsRef={labelsRef} />
    </QueryClientProvider>
  );
}

function TerrainQuotesFeed({ labelsRef }: TerrainQuotesIslandProps) {
  const labels = useTerrainLabels();

  // 喂给外部命令式系统（canvas 动画循环），不是派生状态。
  useEffect(() => {
    labelsRef.current = labels;
  }, [labels, labelsRef]);

  return null;
}
