// 策略脚本、版本、运行配置的读写（SIGLA-1978）。写入回执后按子树失效重拉，不在本地拼列表：Bot 对话里的 AI 与别的设备也会改它们。
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand, Network } from "@sigla/shared-kernel";

import type { StrategyListFilter } from "../../application/authoring";
import type {
  CreateStrategyInput,
  RunConfigInput,
  SaveVersionInput,
} from "../../infrastructure/client/strategyApi";
import type { StrategyRuntime } from "../../infrastructure/client/strategyRuntime";
import { useStrategyRuntime } from "../providers/strategyRuntimeSlot";
import {
  callStrategy,
  enabledFor,
  enabledForScriptQuery,
  strategyKeys,
  strategyRootKey,
  type Session,
} from "./strategyQuery";

/** 官方模板随 Worker 发版才变：一次会话里不用反复拉。 */
const TEMPLATES_STALE_MS = 60 * 60 * 1000;

/** 官方模板（带参数默认值），不经 AI 直接拿来建策略。 */
export function useStrategyTemplates(session: Session, demand: MarketDataDemand) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: strategyKeys.templates(strategyRootKey(network, runtime, session)),
    queryFn: () => callStrategy(runtime, session, (api) => api.listTemplates()),
    enabled: enabledFor(session, demand),
    staleTime: TEMPLATES_STALE_MS,
  });
}

/**
 * 策略列表（概览：版本数、最新版本、活跃部署、归属 Bot、Live / Paper 运行汇总）+ 顶部汇总；`botId` 只看归属这个 Bot 的
 *（SIGLA-2187）。
 */
export function useStrategies(
  session: Session,
  demand: MarketDataDemand,
  filter: StrategyListFilter = {},
) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    ...strategiesQuery(network, runtime, session, filter),
    enabled: enabledFor(session, demand),
  });
}

/** 策略列表的 key 与请求：`useStrategies` 与删 Bot 时按需拉（`useBotDeployments`）共用同一份缓存。 */
export function strategiesQuery(
  network: Network,
  runtime: StrategyRuntime,
  session: Session,
  filter: StrategyListFilter = {},
) {
  const { botId } = filter;
  return queryOptions({
    queryKey:
      botId === undefined
        ? strategyKeys.strategies(strategyRootKey(network, runtime, session))
        : strategyKeys.strategiesOfBot(strategyRootKey(network, runtime, session), botId),
    queryFn: () =>
      callStrategy(runtime, session, (api) =>
        api.listStrategies(botId === undefined ? {} : { botId }),
      ),
  });
}

/** 归属这个 Bot 的策略：建它的对话、活跃部署数与其中的实盘数（SIGLA-2187，Bot 资料页、删 Bot 提示用）。 */
export function useBotStrategies(session: Session, botId: string, demand: MarketDataDemand) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: strategyKeys.botStrategies(strategyRootKey(network, runtime, session), botId),
    queryFn: () => callStrategy(runtime, session, (api) => api.listBotStrategies(botId)),
    enabled: enabledFor(session, demand) && botId !== "",
  });
}

/** 一个策略：版本列表（不含源码）+ 运行配置 + 运行表现（合计与每个部署）。 */
export function useStrategy(session: Session, scriptId: string, demand: MarketDataDemand) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: strategyKeys.strategy(strategyRootKey(network, runtime, session), scriptId),
    queryFn: () => callStrategy(runtime, session, (api) => api.getStrategy(scriptId)),
    enabled: enabledForScriptQuery(queryClient, session, demand, scriptId),
  });
}

/** 一个版本（含源码、参数声明）。版本不可修改，取到一次就不再过期。 */
export function useStrategyVersion(session: Session, versionId: string, demand: MarketDataDemand) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: strategyKeys.version(strategyRootKey(network, runtime, session), versionId),
    queryFn: () => callStrategy(runtime, session, (api) => api.getVersion(versionId)),
    enabled: enabledFor(session, demand) && versionId !== "",
    staleTime: Infinity,
  });
}

export function useRunConfig(session: Session, runConfigId: string, demand: MarketDataDemand) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: strategyKeys.runConfig(strategyRootKey(network, runtime, session), runConfigId),
    queryFn: () => callStrategy(runtime, session, (api) => api.getRunConfig(runConfigId)),
    enabled: enabledFor(session, demand) && runConfigId !== "",
  });
}

export function useCreateStrategy(session: Session) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateStrategyInput) =>
      callStrategy(runtime, session, (api) => api.createStrategy(input)),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: strategyKeys.strategies(strategyRootKey(network, runtime, session)),
      }),
  });
}

export function useRenameStrategy(session: Session) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ scriptId, name }: { readonly scriptId: string; readonly name: string }) =>
      callStrategy(runtime, session, (api) => api.renameStrategy(scriptId, name)),
    onSuccess: async () => {
      const root = strategyRootKey(network, runtime, session);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: strategyKeys.strategies(root) }),
        queryClient.invalidateQueries({ queryKey: strategyKeys.deployments(root) }),
        queryClient.invalidateQueries({ queryKey: strategyKeys.observations(root) }),
      ]);
    },
  });
}

export function useDeleteStrategy(session: Session) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (scriptId: string) =>
      callStrategy(runtime, session, (api) => api.deleteStrategy(scriptId)),
    onSuccess: async (_, scriptId) => {
      const root = strategyRootKey(network, runtime, session);
      const detailKey = strategyKeys.strategy(root, scriptId);
      const historyKey = strategyKeys.backtestHistory(root, scriptId);
      // 详情页尚未退出时，观察者重渲染会重建已移除的查询。
      queryClient.setQueryDefaults(detailKey, { enabled: false });
      queryClient.setQueryDefaults(historyKey, { enabled: false });
      queryClient.removeQueries({ queryKey: detailKey });
      queryClient.removeQueries({ queryKey: historyKey });
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: strategyKeys.strategies(root),
          predicate: ({ queryKey }) => queryKey[detailKey.length - 1] !== scriptId,
        }),
        queryClient.invalidateQueries({ queryKey: strategyKeys.observations(root) }),
        queryClient.invalidateQueries({ queryKey: strategyKeys.quota(root) }),
      ]);
    },
  });
}

/** 保存新版本（模板 id 或源码）：每次保存都是新版本，校验不过的错误带 `issues`（行列号）。 */
export function useSaveStrategyVersion(session: Session) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      scriptId,
      input,
    }: {
      readonly scriptId: string;
      readonly input: SaveVersionInput;
    }) => callStrategy(runtime, session, (api) => api.saveVersion(scriptId, input)),
    // 列表的「最新版本」与该策略的版本列表都变了；`strategies` 是 `strategy(id)` 的前缀，一次失效两处。
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: strategyKeys.strategies(strategyRootKey(network, runtime, session)),
      }),
  });
}

export function useCreateRunConfig(session: Session) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      scriptId,
      config,
    }: {
      readonly scriptId: string;
      readonly config: RunConfigInput;
    }) => callStrategy(runtime, session, (api) => api.createRunConfig(scriptId, config)),
    onSuccess: (runConfig) =>
      queryClient.invalidateQueries({
        queryKey: strategyKeys.strategy(
          strategyRootKey(network, runtime, session),
          runConfig.scriptId,
        ),
      }),
  });
}

/** 改运行配置（不产生新版本）。 */
export function useUpdateRunConfig(session: Session) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      runConfigId,
      config,
    }: {
      readonly runConfigId: string;
      readonly config: RunConfigInput;
    }) => callStrategy(runtime, session, (api) => api.updateRunConfig(runConfigId, config)),
    onSuccess: async (runConfig) => {
      const root = strategyRootKey(network, runtime, session);
      queryClient.setQueryData(strategyKeys.runConfig(root, runConfig.id), runConfig);
      await queryClient.invalidateQueries({
        queryKey: strategyKeys.strategy(root, runConfig.scriptId),
      });
    },
  });
}
