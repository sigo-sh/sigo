// 交易策略与 kill switch（SIGLA-1833）：读、改（整份替换）、拉下 / 解除 kill switch。token 不进 queryKey，每次请求现从壳的会话
// 存储取（同 `useBotQuota`）。调松 / 解除只在手机：服务端按会话判，壳按视图 `canLoosen` 决定给不给入口。
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand, Network } from "@sigla/shared-kernel";

import type { TradingPolicy } from "../../domain/entities/tradingPolicy";
import type { TradingPolicyView } from "../../domain/value-objects/write/tradingPolicyProtocol";
import { withOwnerSession } from "../../infrastructure/client/ownerSession";
import type {
  OwnerSessionRef,
  TradeExecutionRuntime,
} from "../../infrastructure/client/tradeExecutionRuntime";
import {
  fetchTradingPolicy,
  saveTradingPolicy,
  setKillSwitch,
  TradingPolicyError,
} from "../../infrastructure/client/tradingPolicyApi";
import { useTradeExecutionRuntime } from "../providers/tradeExecutionRuntimeSlot";

type Session = OwnerSessionRef | null | undefined;

function tradingPolicyKey(runtime: TradeExecutionRuntime, network: Network, session: Session) {
  return [
    "execution-trading-policy",
    network,
    runtime.executionOrigin(),
    session?.walletAddress,
    session?.userId,
  ] as const;
}

function run<T>(
  runtime: TradeExecutionRuntime,
  session: Session,
  call: (origin: string, accessToken: string) => Promise<T>,
) {
  return withOwnerSession(runtime, session, {
    run: call,
    error: (kind) =>
      new TradingPolicyError(kind === "session_invalid" ? "session_invalid" : "unknown"),
    isSessionInvalid: (error) =>
      error instanceof TradingPolicyError && error.failure === "session_invalid",
  });
}

/** 所有者交易策略视图。屏失焦 / 进后台不拉（ADR-0130）。 */
export function useTradingPolicy(session: Session, demand: MarketDataDemand) {
  const runtime = useTradeExecutionRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: tradingPolicyKey(runtime, network, session),
    queryFn: () => run(runtime, session, fetchTradingPolicy),
    enabled: session != null && demand.data,
  });
}

/** 写成功即把回来的视图放进缓存（服务端规范化过的数值为准）。 */
function useApplyView(session: Session) {
  const runtime = useTradeExecutionRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return (view: TradingPolicyView) =>
    queryClient.setQueryData(tradingPolicyKey(runtime, network, session), view);
}

/** 整份替换策略：调松在非手机会话上抛 `phone_required`，越界抛 `invalid_policy`（带 `field`）。 */
export function useSaveTradingPolicy(session: Session) {
  const runtime = useTradeExecutionRuntime();
  const apply = useApplyView(session);
  return useMutation({
    mutationFn: (policy: TradingPolicy) =>
      run(runtime, session, (origin, accessToken) =>
        saveTradingPolicy(origin, accessToken, policy),
      ),
    onSuccess: apply,
  });
}

/** 拉下（三端）/ 解除（只手机）kill switch。 */
export function useSetKillSwitch(session: Session) {
  const runtime = useTradeExecutionRuntime();
  const apply = useApplyView(session);
  return useMutation({
    mutationFn: (engaged: boolean) =>
      run(runtime, session, (origin, accessToken) => setKillSwitch(origin, accessToken, engaged)),
    onSuccess: apply,
  });
}
