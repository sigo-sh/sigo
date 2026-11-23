import { useQuery } from "@tanstack/react-query";
import type BigNumber from "bignumber.js";

import { demandQueryGates, type Address, type MarketDataDemand } from "@sigla/shared-kernel";

import { calculateSpotEarnSummary } from "../../../domain/calculators/SpotEarnBalanceCalculator";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";

export interface SpotEarnSummaryQueryState {
  readonly totalSuppliedUsdc: BigNumber | undefined;
  readonly totalBorrowedUsdc: BigNumber | undefined;
  readonly healthFactorPercent: BigNumber | undefined;
  readonly isLoading: boolean;
  readonly isError: boolean;
  readonly refetch: () => Promise<unknown>;
}

export function useSpotEarnSummary(
  address: Address | undefined,
  demand: MarketDataDemand,
): SpotEarnSummaryQueryState {
  const runtime = useSpotRuntime();
  const hasAddress = address !== undefined;
  const accountQuery = useQuery({
    queryKey: ["spot", "lending-account-state", address, runtime.account],
    queryFn: () => runtime.account.getLendingAccountState(address!),
    staleTime: 30_000,
    ...demandQueryGates(demand, hasAddress),
  });
  const reservesQuery = useQuery({
    queryKey: ["spot", "lending-supply-metadata", runtime.account],
    queryFn: () => runtime.account.getLendingSupplyMetadata(),
    staleTime: 60_000,
    ...demandQueryGates(demand, hasAddress),
  });
  const isError = hasAddress && (accountQuery.isError || reservesQuery.isError);
  const summary =
    isError || accountQuery.data === undefined || reservesQuery.data === undefined
      ? undefined
      : calculateSpotEarnSummary(accountQuery.data, reservesQuery.data);

  return {
    totalSuppliedUsdc: summary?.totalSuppliedUsdc,
    totalBorrowedUsdc: summary?.totalBorrowedUsdc,
    healthFactorPercent: summary?.healthFactorPercent,
    isLoading: hasAddress && (accountQuery.isLoading || reservesQuery.isLoading),
    isError,
    refetch: () => Promise.allSettled([accountQuery.refetch(), reservesQuery.refetch()]),
  };
}
