// 模拟部署：列表（翻页）、详情、权益曲线、事件（翻页）与生命周期操作（SIGLA-1978）。部署每根收盘才推进（最快 15 分钟），
// 不轮询：重新聚焦时 React Query 自己会再拉。任何生命周期操作成功后，部署子树、策略列表（概览带活跃部署）与配额一起失效。
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import type {
  LiveDriftChoice,
  LiveStopPosition,
} from "../../application/deployment/live/liveLifecycle";
import type { LiveStartSource } from "../../application/deployment/startLive";
import {
  activeLiveDeployments,
  liveDeploymentOn,
  type ActiveLiveDeployment,
  type LiveDeploymentListInput,
} from "../../domain/calculators/activeLiveDeployments";
import type { DeploymentEvent } from "../../domain/entities/deployment";
import type {
  StartDeploymentInput,
  StartLiveDeploymentInput,
  StrategyApi,
} from "../../infrastructure/client/strategyApi";
import { useStrategyRuntime } from "../providers/strategyRuntimeSlot";
import {
  callStrategy,
  enabledFor,
  invalidateAfterDeploymentWrite,
  strategyKeys,
  strategyRootKey,
  type Session,
  type StrategyRootKey,
} from "./strategyQuery";

function deploymentKey(root: StrategyRootKey, deploymentId: string) {
  return [...strategyKeys.deployments(root), "one", deploymentId] as const;
}

/** 部署列表（新启动的在前，翻页）；`status`：active = 运行中 + 暂停中，不给 = 全部。 */
export function useDeployments(
  session: Session,
  filter: { readonly status?: "active" | "stopped" },
  demand: MarketDataDemand,
) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  const { status } = filter;
  return useInfiniteQuery({
    queryKey: [
      ...strategyKeys.deployments(strategyRootKey(network, runtime, session)),
      "list",
      status ?? "all",
    ],
    queryFn: ({ pageParam }) =>
      callStrategy(runtime, session, (api) =>
        api.listDeployments({
          ...(status === undefined ? {} : { status }),
          ...(pageParam === undefined ? {} : { before: pageParam }),
        }),
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextBefore ?? undefined,
    enabled: enabledFor(session, demand),
  });
}

/** 交易页的投影：React Query 按数据引用记住结果，部署列表没变就不重算（ADR-0131 决策 2）。 */
const selectActiveLive = (page: { readonly items: readonly LiveDeploymentListInput[] }) =>
  activeLiveDeployments(page.items);
const NO_LIVE_DEPLOYMENTS: readonly ActiveLiveDeployment[] = [];

/**
 * 名下活跃（运行中 + 暂停中）的实盘部署（SIGLA-2055）：活跃部署最多 `MAX_ACTIVE_DEPLOYMENTS` 个，列表一页就全了。两壳交易页
 * 拿它判「该币有实盘部署在跑」的提示，mobile 的 Strategy (n) 还逐个列出。在部署子树下，生命周期操作成功后一起失效。
 */
export function useActiveLiveDeployments(
  session: Session,
  demand: MarketDataDemand,
): readonly ActiveLiveDeployment[] {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  const query = useQuery({
    queryKey: [
      ...strategyKeys.deployments(strategyRootKey(network, runtime, session)),
      "active-live",
    ],
    queryFn: () =>
      callStrategy(runtime, session, (api) => api.listDeployments({ status: "active" })),
    select: selectActiveLive,
    enabled: enabledFor(session, demand),
  });
  return query.data ?? NO_LIVE_DEPLOYMENTS;
}

/** 这个币上在跑的实盘部署（主账户同币只能有一个实盘部署）；没有或币未定为 null。与 `useActiveLiveDeployments` 同一份缓存。 */
export function useLiveDeploymentOn(
  session: Session,
  demand: MarketDataDemand,
  coin: string | null,
): ActiveLiveDeployment | null {
  const deployments = useActiveLiveDeployments(session, demand);
  return coin === null ? null : liveDeploymentOn(deployments, coin);
}

/**
 * 开实盘流程的检查步（SIGLA-2053）：来源 = 照抄模拟部署或版本 + 运行配置。只读；屏重新拿到焦点就重拉，所有者去改了委托 /
 * 审批模式 / 限额回来能看到新结果。
 */
export function useLiveStartChecks(
  session: Session,
  source: LiveStartSource,
  demand: MarketDataDemand,
) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: [
      ...strategyKeys.deployments(strategyRootKey(network, runtime, session)),
      "live-start",
      source,
    ],
    queryFn: () => callStrategy(runtime, session, (api) => api.getLiveStartChecks(source)),
    enabled: enabledFor(session, demand),
  });
}

/** 部署详情：部署、按最近收盘价的账户、最近 100 条事件、全部引擎升级记录。 */
export function useDeployment(session: Session, deploymentId: string, demand: MarketDataDemand) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: deploymentKey(strategyRootKey(network, runtime, session), deploymentId),
    queryFn: () => callStrategy(runtime, session, (api) => api.getDeployment(deploymentId)),
    enabled: enabledFor(session, demand) && deploymentId !== "",
  });
}

export function useDeploymentEquity(
  session: Session,
  deploymentId: string,
  demand: MarketDataDemand,
) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: [
      ...deploymentKey(strategyRootKey(network, runtime, session), deploymentId),
      "equity",
    ],
    queryFn: () => callStrategy(runtime, session, (api) => api.getDeploymentEquity(deploymentId)),
    enabled: enabledFor(session, demand) && deploymentId !== "",
  });
}

/** 部署的运行表现（SIGLA-2186）：统计指标（同回测报告口径）、每笔净盈亏分桶、最近 30 个 UTC 日的每日盈亏。 */
export function useDeploymentPerformance(
  session: Session,
  deploymentId: string,
  demand: MarketDataDemand,
) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  return useQuery({
    queryKey: [
      ...deploymentKey(strategyRootKey(network, runtime, session), deploymentId),
      "performance",
    ],
    queryFn: () =>
      callStrategy(runtime, session, (api) => api.getDeploymentPerformance(deploymentId)),
    enabled: enabledFor(session, demand) && deploymentId !== "",
  });
}

/** 部署事件（新的在前，翻页）；`kind` 筛种类，成交记录 = `["fill", "trade"]`。 */
export function useDeploymentEvents(
  session: Session,
  deploymentId: string,
  filter: { readonly kind?: readonly DeploymentEvent["kind"][] },
  demand: MarketDataDemand,
) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  const kinds = filter.kind === undefined ? null : [...filter.kind].sort();
  return useInfiniteQuery({
    queryKey: [
      ...deploymentKey(strategyRootKey(network, runtime, session), deploymentId),
      "events",
      kinds,
    ],
    queryFn: ({ pageParam }) =>
      callStrategy(runtime, session, (api) =>
        api.listDeploymentEvents(deploymentId, {
          ...(kinds === null ? {} : { kind: kinds }),
          ...(pageParam === undefined ? {} : { before: pageParam }),
        }),
      ),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.nextBefore ?? undefined,
    enabled: enabledFor(session, demand) && deploymentId !== "",
  });
}

function useDeploymentWrite<TInput, TOutput>(
  session: Session,
  write: (api: StrategyApi, input: TInput) => Promise<TOutput>,
) {
  const runtime = useStrategyRuntime();
  const network = useCurrentNetwork();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: TInput) => callStrategy(runtime, session, (api) => write(api, input)),
    onSuccess: () =>
      invalidateAfterDeploymentWrite(queryClient, strategyRootKey(network, runtime, session)),
  });
}

/**
 * 启动模拟部署：先在沙箱里用历史 K 线预热，同步跑完才回。活跃部署满 10 个是 409 `DEPLOYMENT_QUOTA_EXCEEDED`；
 * 预热时脚本出错是 422 `SCRIPT_FAILED`（错误带 `failure`）。
 */
export function useStartDeployment(session: Session) {
  return useDeploymentWrite(session, (api, input: StartDeploymentInput) =>
    api.startDeployment(input),
  );
}

/**
 * 开实盘（只在手机上）：先经 Bot 给该币设逐仓杠杆，设上了才建部署，同步跑完才回。预检不过是 422，错误码是第一条原因（如
 * `insufficient_usdc`、`set_leverage_failed`）；什么都没交易。
 */
export function useStartLiveDeployment(session: Session) {
  return useDeploymentWrite(session, (api, input: StartLiveDeploymentInput) =>
    api.startLiveDeployment(input),
  );
}

/** 暂停：之后只走账本、不再开新仓，持仓与止损单保留。 */
export function usePauseDeployment(session: Session) {
  return useDeploymentWrite(session, (api, deploymentId: string) =>
    api.pauseDeployment(deploymentId),
  );
}

/**
 * 恢复：用历史重新预热（同步跑完才回），脚本出错是 422 `SCRIPT_FAILED`。实盘有仓位偏差时不带 `drift` 是 409
 * `POSITION_DRIFT`，`drift: "actual"` = 按交易所上的实际仓位继续。
 */
export function useResumeDeployment(session: Session) {
  return useDeploymentWrite(
    session,
    (api, input: { readonly deploymentId: string; readonly drift?: LiveDriftChoice }) =>
      api.resumeDeployment(input.deploymentId, input.drift),
  );
}

/** 换版本：同一策略的另一个版本；账户与持仓留着，用历史预热新版本。 */
export function useSwitchDeploymentVersion(session: Session) {
  return useDeploymentWrite(
    session,
    (api, input: { readonly deploymentId: string; readonly versionId: string }) =>
      api.switchDeploymentVersion(input.deploymentId, input.versionId),
  );
}

/** 静音开平仓与出错的推送（自动暂停 / 停止照常推送）。 */
export function useMuteDeployment(session: Session) {
  return useDeploymentWrite(
    session,
    (api, input: { readonly deploymentId: string; readonly muted: boolean }) =>
      api.muteDeployment(input.deploymentId, input.muted),
  );
}

/**
 * 停止：模拟按最近一根已收盘 15m 的收盘价平仓，采集落后时是 503 `NO_PRICE`，部署照常运行，稍后再停。实盘按 `position`
 * 平仓（缺省）或保留仓位；没平干净 409 `CLOSE_FAILED`、撤开仓单失败 409 `CANCEL_FAILED`，部署都照常运行。
 */
export function useStopDeployment(session: Session) {
  return useDeploymentWrite(
    session,
    (api, input: { readonly deploymentId: string; readonly position?: LiveStopPosition }) =>
      api.stopDeployment(input.deploymentId, input.position),
  );
}

/** 所有者回来后一键恢复因 30 天没打开 App 而暂停的部署。 */
export function useResumeDormantDeployments(session: Session) {
  return useDeploymentWrite(session, (api, _input: void) => api.resumeDormantDeployments());
}
