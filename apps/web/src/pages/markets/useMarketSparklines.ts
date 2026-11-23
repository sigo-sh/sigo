/**
 * Markets 表与 Movers 卡的 7d 迷你走势线取数：每个 coin 一次 `candleSnapshot`（4h × 42 根）。
 *
 * **逐 coin 独立 query**：行数随「加载更多」增长时已取到的不重取，某个 coin 失败只是它没有线。
 * **只给渲染出来的行取**：HL `/info` 有按 IP 的权重限流，`candleSnapshot` 单发权重不低，
 * 全量 universe 一次打满会触发限流横幅——调用方只传当前可见的 coin。
 * 走势线表达的是「这一周的形状」，所以一次性快照、不轮询。
 */
import { useQueries } from "@tanstack/react-query";

import { createInfoClient, mapCandle, type CandleInterval } from "@sigla/shared-kernel";

import { platformRuntime } from "@/boot/platformRuntime";
import { sparklinePoints, type SparklineGeometry } from "@/platform/sparkline/sparkline";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const SPARKLINE_INTERVAL: CandleInterval = "4h";
const SPARKLINE_STALE_MS = 5 * 60 * 1000;

/** 对齐设计稿 `viewBox="0 0 88 32"`。 */
export const MARKETS_SPARKLINE_GEOMETRY: SparklineGeometry = { width: 88, height: 32 };

const infoClient = createInfoClient(platformRuntime.network);

/** coin → `<polyline points>`；取不到 / 画不出的 coin 不在表里。 */
export type MarketSparklines = ReadonlyMap<string, string>;

export function useMarketSparklines(coins: ReadonlyArray<string>): MarketSparklines {
  const network = platformRuntime.network.getCurrentNetwork();
  const results = useQueries({
    queries: coins.map((coin) => ({
      queryKey: ["markets", "sparkline", network, coin],
      queryFn: async ({ signal }: { readonly signal: AbortSignal }): Promise<string | null> => {
        const endTime = Date.now();
        const raw = await infoClient.candleSnapshot(
          { coin, interval: SPARKLINE_INTERVAL, startTime: endTime - WEEK_MS, endTime },
          signal,
        );
        return sparklinePoints(raw.map(mapCandle), MARKETS_SPARKLINE_GEOMETRY);
      },
      staleTime: SPARKLINE_STALE_MS,
      refetchInterval: false as const,
      retry: 1,
    })),
  });

  const drawn = new Map<string, string>();
  coins.forEach((coin, index) => {
    const points = results[index]?.data;
    if (points) drawn.set(coin, points);
  });
  return drawn;
}
