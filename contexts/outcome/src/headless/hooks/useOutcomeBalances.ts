/**
 * useOutcomeBalances — 用户 spot 余额，双驱动（镜像 useSpotBalances）：
 *   - WS spotState → setQueryData（实时推送）
 *   - React Query 60s 轮询（WS 断线兜底）
 * 暴露按 quoteToken / token id 取可用额的派生 helper（available = total − hold 收在 entity）。
 */
import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import BigNumber from "bignumber.js";

import { demandQueryGates, type Address, type MarketDataDemand } from "@sigla/shared-kernel";

import { OutcomeBalance } from "../../domain/entities/OutcomeBalance";
import type { OutcomeRuntime } from "../providers/outcomeRuntime";
import { useOutcomeRuntime } from "../providers/outcomeRuntimeSlot";

const EMPTY: readonly [] = [];
const ZERO = new BigNumber(0);

export interface OutcomeBalancesView {
  readonly balances: ReadonlyArray<OutcomeBalance>;
  readonly isLoading: boolean;
  readonly isError: boolean;
  /** quoteToken（USDC/USDH）可用余额。 */
  readonly quoteAvailable: (quoteToken: string) => BigNumber;
  /** 指定 outcome token（= outcomeId*10+side）的可用持仓 share。 */
  readonly sharesAvailable: (tokenId: number) => BigNumber;
}

/** 余额 query 键（票据 runtime 直读同一份缓存，不另开订阅）。 */
export function outcomeBalancesQueryKey(
  address: Address | undefined,
  account: OutcomeRuntime["account"],
): readonly ["outcome", "balances", Address | undefined, OutcomeRuntime["account"]] {
  return ["outcome", "balances", address, account];
}

export function useOutcomeBalances(
  address: Address | undefined,
  demand: MarketDataDemand,
): OutcomeBalancesView {
  const queryClient = useQueryClient();
  const runtime = useOutcomeRuntime();
  // 失焦即退订（ADR-0130）：这条 WS 与 60s 轮询是同一份余额的两个源，闸要同时落在两处。
  const wantsData = demand.data;

  useEffect(() => {
    if (!address || !wantsData) return;
    return runtime.sub.subscribeSpotClearinghouseState(address, (balances) => {
      queryClient.setQueryData(outcomeBalancesQueryKey(address, runtime.account), balances);
    });
  }, [address, queryClient, runtime, wantsData]);

  const query = useQuery({
    queryKey: outcomeBalancesQueryKey(address, runtime.account),
    queryFn: () => runtime.account.getBalances(address!),
    ...demandQueryGates(demand, !!address),
    refetchInterval: 60_000,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
    // 实体投影只按数据身份做一次（ADR-0131）：`select` 在 query data 身份稳定时不重跑，
    // 避免了「每次 render 重建整张余额表」的 render 期派生。
    select: (fields) => fields.map((f) => new OutcomeBalance(f)),
  });

  const balances = query.data ?? EMPTY;

  const quoteAvailable = (quoteToken: string): BigNumber =>
    balances.find((b) => b.coin === quoteToken)?.available ?? ZERO;

  const sharesAvailable = (tokenId: number): BigNumber =>
    balances.find((b) => b.token === tokenId)?.available ?? ZERO;

  return {
    balances,
    isLoading: query.isLoading,
    isError: query.isError,
    quoteAvailable,
    sharesAvailable,
  };
}
