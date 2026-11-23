/**
 * useFundingComparisonRows —— Funding Comparison 页的行读模型（SIGLA-1368）。
 *
 * 跨 3 个取数源的 join：predictedFundings 快照（一次性）、主 DEX market 名单（isTradable 判据，
 * 复用 `usePerpDexMultiverse` 的缓存，零额外请求）、WS assetCtxs（OI 名义价值，复用全局常驻订阅，
 * 不新开连接，ADR「每个 context 不各开 WS」）。
 *
 * entity 构造走 `useMemo`（entity-of-ddd.md 合法落点 3）：三个输入任一引用不变就不重新 join。
 */
import { useMemo } from "react";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";

import { projectFundingComparisonRows } from "../../../application/funding-comparison/projectFundingComparisonRows";
import type { FundingComparisonRow } from "../../../domain/entities/FundingComparisonRow";
import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import { usePerpDexMultiverse } from "../market-data/universe/usePerpDexMultiverse";
import { useAllAssetCtxs } from "../market-data/useAllAssetCtxs";
import { usePredictedFundings } from "./usePredictedFundings";

export interface FundingComparisonRowsResult {
  readonly rows: ReadonlyArray<FundingComparisonRow>;
  readonly isPending: boolean;
  readonly isError: boolean;
  readonly dataUpdatedAt: number;
  readonly refetch: () => void;
}

const EMPTY_MARKETS: ReadonlyArray<PerpMarket> = [];

export function useFundingComparisonRows(): FundingComparisonRowsResult {
  const predictedFundings = usePredictedFundings();
  const multiverse = usePerpDexMultiverse();
  const assetCtxsByCoin = useAllAssetCtxs(ACTIVE_MARKET_DATA_DEMAND);

  const mainDexMarkets = multiverse.data?.markets ?? EMPTY_MARKETS;
  const mainDexMarketsByCoin = useMemo(() => {
    const byCoin = new Map<string, PerpMarket>();
    for (const market of mainDexMarkets) {
      if (market.isMainDex) byCoin.set(market.coin, market);
    }
    return byCoin;
  }, [mainDexMarkets]);

  const rows = useMemo(() => {
    if (predictedFundings.data === undefined) return [];
    return projectFundingComparisonRows(
      predictedFundings.data,
      mainDexMarketsByCoin,
      assetCtxsByCoin,
    );
  }, [predictedFundings.data, mainDexMarketsByCoin, assetCtxsByCoin]);

  return {
    rows,
    isPending: predictedFundings.isPending || multiverse.isPending,
    isError: predictedFundings.isError || multiverse.isError,
    dataUpdatedAt: predictedFundings.dataUpdatedAt,
    refetch: () => {
      void predictedFundings.refetch();
      void multiverse.refetch();
    },
  };
}
