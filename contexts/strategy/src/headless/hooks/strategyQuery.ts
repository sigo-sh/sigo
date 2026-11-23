// 策略脚本 hooks 共用的 queryKey 与请求入口（SIGLA-1978）。token 不进 key：key 只含网络、origin 与会话的非 secret 维度
// （钱包 / user / revision），每次请求现经 `withOwnerSession` 读 token。
import type { QueryClient, QueryKey } from "@tanstack/react-query";

import type { MarketDataDemand, Network } from "@sigla/shared-kernel";

import { withOwnerSession } from "../../infrastructure/client/ownerSession";
import { createStrategyApi, type StrategyApi } from "../../infrastructure/client/strategyApi";
import type {
  StrategyOwnerSession,
  StrategyRuntime,
} from "../../infrastructure/client/strategyRuntime";

export type Session = StrategyOwnerSession | null | undefined;

/** 本所有者全部策略数据的根：写操作按子树失效，换会话（revision 变）整棵不复用。 */
export function strategyRootKey(network: Network, runtime: StrategyRuntime, session: Session) {
  return [
    "strategy",
    network,
    runtime.strategyOrigin(),
    session?.walletAddress,
    session?.userId,
    session?.revision,
  ] as const;
}

export const strategyKeys = {
  templates: (root: StrategyRootKey) => [...root, "templates"] as const,
  strategies: (root: StrategyRootKey) => [...root, "scripts"] as const,
  /** 归属某个 Bot 的策略（SIGLA-2187）；在 `strategies` 之下，策略与部署的写操作一并失效。 */
  strategiesOfBot: (root: StrategyRootKey, botId: string) =>
    [...root, "scripts", "of-bot", botId] as const,
  botStrategies: (root: StrategyRootKey, botId: string) =>
    [...root, "scripts", "bot-strategies", botId] as const,
  strategy: (root: StrategyRootKey, scriptId: string) => [...root, "scripts", scriptId] as const,
  version: (root: StrategyRootKey, versionId: string) => [...root, "versions", versionId] as const,
  runConfig: (root: StrategyRootKey, runConfigId: string) =>
    [...root, "run-configs", runConfigId] as const,
  range: (root: StrategyRootKey, coin: string, interval: string) =>
    [...root, "range", coin, interval] as const,
  backtestHistory: (root: StrategyRootKey, scriptId: string) =>
    [...root, "backtest-history", scriptId] as const,
  backtest: (root: StrategyRootKey, backtestId: string) =>
    [...root, "backtests", backtestId] as const,
  quota: (root: StrategyRootKey) => [...root, "quota"] as const,
  deployments: (root: StrategyRootKey) => [...root, "deployments"] as const,
  /** 观察点库（SIG-202）；某条的某个修订在它之下，库与「被谁用」一并失效。 */
  observations: (root: StrategyRootKey) => [...root, "observations"] as const,
  observation: (root: StrategyRootKey, observationId: string, revision: number | "latest") =>
    [...root, "observations", observationId, revision] as const,
};

export type StrategyRootKey = ReturnType<typeof strategyRootKey>;

/** 启停部署之后：部署、策略列表（活跃部署与运行汇总）、额度都会变，按子树失效重拉。 */
export function invalidateAfterDeploymentWrite(queryClient: QueryClient, root: StrategyRootKey) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: strategyKeys.deployments(root) }),
    queryClient.invalidateQueries({ queryKey: strategyKeys.strategies(root) }),
    queryClient.invalidateQueries({ queryKey: strategyKeys.quota(root) }),
  ]);
}

export function callStrategy<T>(
  runtime: StrategyRuntime,
  session: Session,
  run: (api: StrategyApi) => Promise<T>,
): Promise<T> {
  return withOwnerSession(runtime, session, (origin, accessToken) =>
    run((runtime.createApi ?? createStrategyApi)(origin, accessToken)),
  );
}

/** 有会话且屏需要数据才拉（屏失焦 / 进后台不拉，ADR-0130）。 */
export function enabledFor(session: Session, demand: MarketDataDemand): boolean {
  return session != null && demand.data;
}

export function enabledForScriptQuery(
  client: QueryClient,
  session: Session,
  demand: MarketDataDemand,
  scriptId: string,
) {
  return ({ queryKey }: { readonly queryKey: QueryKey }) =>
    enabledFor(session, demand) &&
    scriptId !== "" &&
    client.getQueryDefaults(queryKey).enabled !== false;
}
