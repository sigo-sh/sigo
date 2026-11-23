/**
 * useOutcomeProbabilityHistory —— 详情页概率折线图的多线历史数据（SIGLA-1361）。
 * 逐 coin 拉 `candleSnapshot`（同 use24hHighLow 模式），派生交给纯函数
 * `candlesToProbabilitySeries` / `resolveOutcomeProbabilityWindow`。
 */
import { useQuery } from "@tanstack/react-query";

import { demandQueryGates, type MarketDataDemand } from "@sigla/shared-kernel";

import {
  candlesToProbabilitySeries,
  resolveOutcomeProbabilityWindow,
  type OutcomeProbabilityPoint,
  type OutcomeProbabilityWindow,
} from "../../domain/calculators/outcomeProbabilityHistory";
import { useOutcomeRuntime } from "../providers/outcomeRuntimeSlot";

export interface OutcomeProbabilityLineInput {
  readonly coin: string;
  readonly label: string;
}

export interface OutcomeProbabilityLine {
  readonly coin: string;
  readonly label: string;
  readonly points: ReadonlyArray<OutcomeProbabilityPoint>;
}

export function useOutcomeProbabilityHistory(
  lines: ReadonlyArray<OutcomeProbabilityLineInput>,
  window: OutcomeProbabilityWindow,
  demand: MarketDataDemand,
) {
  const runtime = useOutcomeRuntime();
  const coinKey = lines.map((line) => line.coin).join(",");

  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- lines 的身份已经由同序的 coinKey 字符串代表；label 只做展示不影响请求参数。
  return useQuery<ReadonlyArray<OutcomeProbabilityLine>>({
    queryKey: ["outcome", "probabilityHistory", runtime.candles, coinKey, window],
    queryFn: async () => {
      const { interval, startTime } = resolveOutcomeProbabilityWindow(window, Date.now());
      return Promise.all(
        lines.map(async (line) => {
          const candles = await runtime.candles.getCandleSnapshot({
            coin: line.coin,
            interval,
            startTime,
          });
          return {
            coin: line.coin,
            label: line.label,
            points: candlesToProbabilitySeries(candles),
          };
        }),
      );
    },
    ...demandQueryGates(demand, lines.length > 0),
    staleTime: 30_000,
    refetchInterval: 30_000,
  });
}
