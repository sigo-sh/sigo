import type BigNumber from "bignumber.js";

import type { Address, MarketDataDemand } from "@sigla/shared-kernel";

import { useSpotEarnSummary } from "./useSpotEarnSummary";

export interface SpotEarnBalanceQueryState {
  readonly balanceUsdc: BigNumber | undefined;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly refetch: () => Promise<unknown>;
}

export function useSpotEarnBalance(
  address: Address | undefined,
  demand: MarketDataDemand,
): SpotEarnBalanceQueryState {
  const summary = useSpotEarnSummary(address, demand);

  return {
    balanceUsdc: summary.totalSuppliedUsdc,
    isLoading: summary.isLoading,
    isError: summary.isError,
    refetch: summary.refetch,
  };
}
