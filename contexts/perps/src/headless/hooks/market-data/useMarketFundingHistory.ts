import { queryOptions, useQuery } from "@tanstack/react-query";

import type { Network } from "@sigla/shared-kernel";

import type { MarketFundingHistoryQuery } from "../../../application/market/MarketFundingHistoryQuery";
import type {
  AggregatedMarketFundingRate,
  MarketFundingRange,
} from "../../../domain/entities/MarketFundingHistory";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";

function isMarketFundingHistoryQuery(value: unknown): value is MarketFundingHistoryQuery {
  return (
    typeof value === "object" &&
    value !== null &&
    "load" in value &&
    typeof value.load === "function"
  );
}

function marketFundingHistoryOptions(
  query: MarketFundingHistoryQuery,
  network: Network,
  coin: string | undefined,
  range: MarketFundingRange,
) {
  return queryOptions<ReadonlyArray<AggregatedMarketFundingRate>, Error>({
    queryKey: ["perps", "marketFundingHistory", network, coin, range],
    meta: { marketFundingHistory: query },
    queryFn: ({ meta, signal }) => {
      if (!coin) throw new Error("useMarketFundingHistory: no coin");
      const loader = meta?.["marketFundingHistory"];
      if (!isMarketFundingHistoryQuery(loader)) {
        throw new Error("useMarketFundingHistory: no query loader");
      }
      return loader.load(coin, range, signal);
    },
    enabled: coin !== undefined,
    staleTime: 5 * 60 * 1000,
    retry: 1,
    refetchOnWindowFocus: false,
  });
}

/** 按完整 range preset 读取市场 Funding series；窗口、分页、聚合与累计由内核 query 统一负责。 */
export function useMarketFundingHistory(coin: string | undefined, range: MarketFundingRange) {
  const { marketFundingHistory, network } = usePerpsRuntime();
  return useQuery(marketFundingHistoryOptions(marketFundingHistory, network, coin, range));
}
