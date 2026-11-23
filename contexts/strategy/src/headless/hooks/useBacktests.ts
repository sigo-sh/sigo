// 回测：可回测区间、回测历史（翻页）、单条回测与大块结果、发起回测、配额（SIGLA-1978）。
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import type { Timeframe } from "../../domain/value-objects/timeframe";
import type { RunBacktestInput } from "../../infrastructure/client/strategyApi";
import { useStrategyRuntime } from "../providers/strategyRuntimeSlot";
import {
  callStrategy,
  enabledFor,
  enabledForScriptQuery,
  strategyKeys,
  strategyRootKey,
  type Session,
} from "./strategyQuery";

/** 某币某周期能回测多久（发起回测前提示用）。 */
export function useBacktestableRange(
  session: Session,
  coin: string,
  interval: Timeframe,
  demand: MarketDataDemand,
) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: strategyKeys.range(strategyRootKey(network, runtime, session), coin, interval),
    queryFn: () =>
      callStrategy(runtime, session, (api) => api.getBacktestableRange(coin, interval)),
    enabled: enabledFor(session, demand) && coin !== "",
  });
}

/** 一个策略的回测历史（新的在前，翻页）；给 `versionId` 只看那个版本。 */
export function useBacktestHistory(
  session: Session,
  scriptId: string,
  filter: { readonly versionId?: string },
  demand: MarketDataDemand,
) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  const { versionId } = filter;
  return useInfiniteQuery({
    queryKey: [
      ...strategyKeys.backtestHistory(strategyRootKey(network, runtime, session), scriptId),
      versionId ?? null,
    ],
    queryFn: ({ pageParam }) =>
      callStrategy(runtime, session, (api) =>
        api.listBacktests(scriptId, {
          ...(versionId === undefined ? {} : { versionId }),
          ...(pageParam === undefined ? {} : { before: pageParam }),
        }),
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextBefore ?? undefined,
    enabled: enabledForScriptQuery(queryClient, session, demand, scriptId),
  });
}

/** 一条回测（报告摘要）。回测记录不可修改，取到一次就不再过期。 */
export function useBacktest(session: Session, backtestId: string, demand: MarketDataDemand) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: strategyKeys.backtest(strategyRootKey(network, runtime, session), backtestId),
    queryFn: () => callStrategy(runtime, session, (api) => api.getBacktest(backtestId)),
    enabled: enabledFor(session, demand) && backtestId !== "",
    staleTime: Infinity,
  });
}

/** 回测的大块结果：权益曲线、逐笔交易、成交、没成交的单子。失败的回测没有（404 `DETAILS_NOT_FOUND`）。 */
export function useBacktestDetails(session: Session, backtestId: string, demand: MarketDataDemand) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: [
      ...strategyKeys.backtest(strategyRootKey(network, runtime, session), backtestId),
      "details",
    ],
    queryFn: () => callStrategy(runtime, session, (api) => api.getBacktestDetails(backtestId)),
    enabled: enabledFor(session, demand) && backtestId !== "",
    staleTime: Infinity,
  });
}

/** 配额：今天回测已用 / 上限 / 重置时刻，活跃部署数 / 上限。 */
export function useStrategyQuota(session: Session, demand: MarketDataDemand) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: strategyKeys.quota(strategyRootKey(network, runtime, session)),
    queryFn: () => callStrategy(runtime, session, (api) => api.getQuota()),
    enabled: enabledFor(session, demand),
  });
}

/**
 * 发起回测：同步跑完才回（最长约一分钟）。命中结果复用时 `reused: true`、不计配额；配额用完是 429
 * `BACKTEST_QUOTA_EXCEEDED`（错误带 `retryAfterSeconds`）。
 */
export function useRunBacktest(session: Session) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: RunBacktestInput) =>
      callStrategy(runtime, session, (api) => api.runBacktest(input)),
    onSuccess: async ({ backtest }) => {
      const root = strategyRootKey(network, runtime, session);
      queryClient.setQueryData(strategyKeys.backtest(root, backtest.id), backtest);
      // 回测记录只带版本 id：哪个策略的历史变了要再查一次，直接失效全部历史（每人通常只开着一个）。策略子树一并失效：
      // 列表带「最新回测」，按内容给运行配置的回测可能新建一份运行配置（策略详情的 runConfigs）。
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: [...root, "backtest-history"] }),
        queryClient.invalidateQueries({ queryKey: strategyKeys.quota(root) }),
        queryClient.invalidateQueries({ queryKey: strategyKeys.strategies(root) }),
      ]);
    },
  });
}
