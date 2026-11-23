/**
 * use24hHighLow(coin) —— 头部 24h High/Low（Ticker / HL ctx 都不含，从 candle 派生）。
 * 拉最近 24h 的 1h candle 快照（每根 1h 的 h/l 即含该小时极值 → max/min 即 24h 极值），
 * 经 kernel 的 computeCandleHighLow 求 high/low。header 统计用途，60s 刷新即可（无需 WS）。
 */
import { useQuery } from "@tanstack/react-query";

import {
  computeCandleHighLow,
  demandQueryGates,
  type CandleHighLow,
  type MarketDataDemand,
} from "@sigla/shared-kernel";

import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";

const DAY_MS = 24 * 60 * 60 * 1000;

export function use24hHighLow(coin: string | undefined, demand: MarketDataDemand) {
  const runtime = usePerpsRuntime();
  return useQuery<CandleHighLow | null>({
    queryKey: ["perps", "candle24hHighLow", runtime.candles, coin],
    queryFn: async () => {
      if (!coin) throw new Error("use24hHighLow: no coin");
      const candles = await runtime.candles.getCandleSnapshot({
        coin,
        interval: "1h",
        startTime: Date.now() - DAY_MS,
      });
      return computeCandleHighLow(candles);
    },
    ...demandQueryGates(demand, coin !== undefined),
    staleTime: 60_000,
    refetchInterval: 60_000,
  });
}
