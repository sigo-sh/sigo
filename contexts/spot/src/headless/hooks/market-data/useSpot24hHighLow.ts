/**
 * useSpot24hHighLow(coin) —— 头部 24h High/Low（SpotTicker / HL spot ctx 都不含，从 candle 派生）。
 * 拉最近 24h 的 1h candle 快照（每根 1h 的 h/l 即含该小时极值 → max/min 即 24h 极值），
 * 经 kernel 的 computeCandleHighLow 求 high/low。口径与 perps `use24hHighLow` 同源。
 * header 统计用途，60s 刷新即可（无需 WS）。
 *
 * `coin` 传 `SpotMarket.wsCoin`（`@107` / `PURR/USDC`）——HL candleSnapshot 的 spot coin 语法。
 */
import { useQuery } from "@tanstack/react-query";

import {
  computeCandleHighLow,
  demandQueryGates,
  type CandleHighLow,
  type MarketDataDemand,
} from "@sigla/shared-kernel";

import { useSpotRuntime } from "../../providers/spotRuntimeSlot";

const DAY_MS = 24 * 60 * 60 * 1000;

export function useSpot24hHighLow(coin: string | undefined, demand: MarketDataDemand) {
  const runtime = useSpotRuntime();
  return useQuery<CandleHighLow | null>({
    queryKey: ["spot", "candle24hHighLow", runtime.candles, coin],
    queryFn: async () => {
      if (!coin) throw new Error("useSpot24hHighLow: no coin");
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
