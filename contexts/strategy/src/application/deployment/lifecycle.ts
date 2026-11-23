import { bucketStart } from "../../domain/archive/aggregation";
import { nextRunAfter } from "../../domain/deployment/schedule";
import { pausedDeployment } from "../../domain/deployment/transitions";
import { rewarmEngine, type EngineSnapshot } from "../../domain/engine/session";
import type { Deployment, DeploymentEvent } from "../../domain/entities/deployment";
import { newRiskBlockedBy } from "../../domain/live/delegation";
import { abandonQueuedBar } from "../../domain/live/state";
import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import {
  loadDeployment,
  reportDeployments,
  saveAndNotify,
  warmUp,
  type DeploymentDeps,
  type ScriptFailed,
} from "./deps";
import {
  cancelLiveEntries,
  markLiveResumed,
  pauseLiveDeployment,
  resolveLiveDrift,
  type LiveDriftChoice,
  type LiveOutcomeUnknown,
  type LivePositionDrift,
} from "./live/liveLifecycle";
import {
  accountReadBusy,
  type LiveAccountReadBusy,
  type LiveDelegationBlocked,
  type LiveKillSwitchBlocked,
  type LivePhoneOnly,
  type StrategySessionClient,
} from "./live/liveTrading";

// 部署的暂停 / 恢复 / 换版本 / 静音（模拟 spec §5，SIGLA-1879）。
// - 暂停：不再求值，之后每根只走账本（离场单、强平、资金费照常）；不再开新仓（撤掉限价入场单与待成交的入场单）。
// - 恢复 / 换版本：用归档里截至部署游标的历史重新预热（2026-11-02 大佬裁决）——暂停期间脚本没求值、换版本后新脚本的指标
//   是空的；账户与持仓不动。换版本撤掉开仓单，保留待成交平仓单；旧离场单继续保护当前仓位，平掉后作废（SIGLA-2038）。
// 实盘部署的同名操作在这里分流到 `liveLifecycle.ts`（SIGLA-2047，spec §11.6 / §11.7）：撤单经 Bot 写管线，恢复与换版本只接受
// 手机会话。

/** 实盘的恢复、换版本会产生新风险，只接受手机会话（spec §11.7）。 */
function needsPhone(deployment: Deployment, client: StrategySessionClient | undefined): boolean {
  return deployment.mode === "live" && client !== "mobile";
}

export type DeploymentActionResult =
  | { readonly ok: true; readonly deployment: Deployment }
  | {
      readonly ok: false;
      readonly error: "deployment_not_found" | "deployment_stopped";
    };

export type RewarmResult =
  DeploymentActionResult | { readonly ok: false; readonly error: "no_market_data" } | ScriptFailed;

/** 用户暂停；已暂停的原样返回。 */
export async function pauseDeployment(
  deps: DeploymentDeps,
  deploymentId: string,
): Promise<DeploymentActionResult> {
  const loaded = loadDeployment(deps, deploymentId);
  if (loaded === null) return { ok: false, error: "deployment_not_found" };
  const { deployment, snapshot } = loaded;
  if (deployment.status === "stopped") return { ok: false, error: "deployment_stopped" };
  if (deployment.status === "paused") return { ok: true, deployment };
  if (deployment.mode === "live")
    return { ok: true, deployment: await pauseLiveDeployment(deps, deployment, snapshot, "user") };
  const paused = pausedDeployment(deployment, snapshot, "user", deps.now());
  saveAndNotify(deps, paused);
  await reportDeployments(deps);
  return { ok: true, deployment: paused.deployment };
}

/** 用某个版本重新预热（缺省预热到部署推进到的那根），换上新的信号状态（账本不动）。 */
async function rewarmed(
  deps: DeploymentDeps,
  deployment: Deployment,
  snapshot: EngineSnapshot,
  versionId: string,
  clearOrders: boolean,
  through = deployment.cursor + TIMEFRAME_MS[deployment.config.interval],
) {
  const warmed = await warmUp(deps, versionId, deployment.config, through);
  if (!warmed.ok) return warmed;
  return {
    ok: true as const,
    snapshot: rewarmEngine(snapshot, warmed.snapshot, { clearOrders }),
    last: warmed.last,
  };
}

/** 恢复的结果：模拟只会是 `RewarmResult`；实盘另有手机限定、仓位偏差、下单结果不明、委托不行、kill switch 拉着（SIGLA-2047 ~ 2051）。 */
export type ResumeResult =
  | RewarmResult
  | LivePhoneOnly
  | LivePositionDrift
  | LiveOutcomeUnknown
  | LiveAccountReadBusy
  | LiveDelegationBlocked
  | LiveKillSwitchBlocked;

/**
 * 恢复一个暂停的部署（不论为什么暂停的）；运行中的原样返回。实盘只接受手机会话（spec §11.7）；实盘暂停期间不推进游标，
 * 恢复时预热到最近收盘的那根、从下一根收盘继续，暂停期间的几根不补发单。实盘有没清掉的仓位偏差时要所有者二选一
 *（`driftChoice`，见 `resolveLiveDrift`）；下单结果不明、还没查清时不能恢复（SIGLA-2049）；委托不在有效状态或离到期不到
 * 24 小时也不能恢复（SIGLA-2050）；所有者在 Bot 里还拉着 kill switch 也不能（SIGLA-2051，解除后不自动恢复）。
 */
export async function resumeDeployment(
  deps: DeploymentDeps,
  deploymentId: string,
  client?: StrategySessionClient,
  driftChoice?: LiveDriftChoice,
): Promise<ResumeResult> {
  const loaded = loadDeployment(deps, deploymentId);
  if (loaded === null) return { ok: false, error: "deployment_not_found" };
  const { deployment, snapshot } = loaded;
  if (deployment.status === "stopped") return { ok: false, error: "deployment_stopped" };
  const live = deployment.mode === "live";
  if (needsPhone(deployment, client)) return { ok: false, error: "phone_only" };
  if (deployment.status === "running") return { ok: true, deployment };
  if (live && (snapshot.live?.unknownWrites ?? []).length > 0)
    return { ok: false, error: "outcome_unknown" };
  // 委托不在有效状态、或离到期不到 24 小时：不能恢复（一恢复又会被暂停，SIGLA-2050）
  if (live && deps.live !== undefined) {
    const readiness = await deps.live.gateway.readiness(deps.live.owner);
    const blocked = newRiskBlockedBy(readiness.delegation, deps.now());
    if (blocked !== null) return { ok: false, error: blocked };
    if (readiness.policy.killSwitch) return { ok: false, error: "kill_switch" };
  }
  const settled = live
    ? await resolveLiveDrift(deps, deployment, snapshot, driftChoice).catch(accountReadBusy)
    : { ok: true as const, snapshot, events: [] };
  if (!settled.ok) return settled;
  const { interval } = deployment.config;
  const warmed = await rewarmed(
    deps,
    deployment,
    settled.snapshot,
    deployment.versionId,
    false,
    live ? bucketStart(deps.now(), interval) : undefined,
  );
  if (!warmed.ok) return warmed;
  const resumed: Deployment = {
    ...deployment,
    status: "running",
    pauseReason: null,
    consecutiveErrors: 0,
    ...(live
      ? {
          cursor: warmed.last.time,
          lastClose: warmed.last.close,
          nextRunAt: nextRunAfter(warmed.last.time, interval),
        }
      : {}),
  };
  saveAndNotify(deps, {
    deployment: resumed,
    change: {
      snapshot: live ? markLiveResumed(deployment, warmed.snapshot, deps.now()) : warmed.snapshot,
      events: [...settled.events, { kind: "resumed", time: deps.now() }],
      equity: null,
    },
  });
  return { ok: true, deployment: resumed };
}

export type SwitchVersionResult =
  | RewarmResult
  /** 版本不存在，或不是这个部署的脚本的版本。 */
  | { readonly ok: false; readonly error: "version_not_found" };

/**
 * 换版本（运行中或暂停中都行，状态不变）；换成同一个版本原样返回。实盘只接受手机会话（spec §11.7），撤掉未成交的开仓单；
 * 交易所上的离场单和账本里的离场声明不动，直到新版本同 id 替换、`strategy.cancel` 取消或仓位平掉（spec §11.6）。
 */
export async function switchDeploymentVersion(
  deps: DeploymentDeps,
  deploymentId: string,
  versionId: string,
  client?: StrategySessionClient,
): Promise<SwitchVersionResult | LivePhoneOnly> {
  const loaded = loadDeployment(deps, deploymentId);
  if (loaded === null) return { ok: false, error: "deployment_not_found" };
  const { deployment, snapshot } = loaded;
  const version = deps.repository.getVersion(versionId);
  if (version === null || version.scriptId !== deployment.scriptId) {
    return { ok: false, error: "version_not_found" };
  }
  if (deployment.status === "stopped") return { ok: false, error: "deployment_stopped" };
  const live = deployment.mode === "live";
  if (needsPhone(deployment, client)) return { ok: false, error: "phone_only" };
  if (version.id === deployment.versionId) return { ok: true, deployment };
  const warmed = await rewarmed(deps, deployment, snapshot, version.id, !live);
  if (!warmed.ok) return warmed;
  const dequeued = live
    ? abandonQueuedEntry(deployment, warmed.snapshot)
    : { snapshot: warmed.snapshot, events: [] };
  const cancelled = live
    ? await cancelLiveEntries(deps, deployment, dequeued.snapshot)
    : { snapshot: warmed.snapshot, events: [], unknown: false };
  const switched: Deployment = { ...deployment, versionId: version.id, consecutiveErrors: 0 };
  saveAndNotify(deps, {
    deployment: switched,
    change: {
      snapshot: cancelled.snapshot,
      events: [
        ...dequeued.events,
        ...cancelled.events,
        { kind: "version_switched", time: deps.now(), from: deployment.versionId, to: version.id },
      ],
      equity: null,
    },
  });
  await reportDeployments(deps);
  // 撤开仓单结果不明：运行中的部署按结果不明暂停（SIGLA-2049）
  if (live && cancelled.unknown && switched.status === "running")
    return {
      ok: true,
      deployment: await pauseLiveDeployment(deps, switched, cancelled.snapshot, "unknown"),
    };
  return { ok: true, deployment: switched };
}

/** 实盘换版本：旧版本还在排队的开仓不再发，记一条放弃（SIGLA-2342，`abandonQueuedBar`）。 */
function abandonQueuedEntry(
  deployment: Deployment,
  snapshot: EngineSnapshot,
): { readonly snapshot: EngineSnapshot; readonly events: DeploymentEvent[] } {
  const live = snapshot.live;
  if (live === undefined) return { snapshot, events: [] };
  const { state, abandoned } = abandonQueuedBar(live);
  if (abandoned === null) return { snapshot, events: [] };
  const barClose = live.pending!.candle.time + TIMEFRAME_MS[deployment.config.interval];
  return {
    snapshot: { ...snapshot, live: state },
    events: [
      { kind: "live_skipped", time: barClose, intentId: abandoned, reason: "entry_aborted" },
    ],
  };
}

/** 静音 / 取消静音（开平仓与出错的推送）。 */
export function muteDeployment(
  deps: DeploymentDeps,
  deploymentId: string,
  muted: boolean,
): DeploymentActionResult {
  const deployment = deps.deployments.get(deploymentId);
  if (deployment === null) return { ok: false, error: "deployment_not_found" };
  deps.deployments.setMuted(deploymentId, muted);
  return { ok: true, deployment: { ...deployment, muted } };
}

export interface ResumeDormantResult {
  readonly resumed: readonly Deployment[];
  /** 重新预热失败的（脚本出错 / 归档没有数据），还是暂停着。 */
  readonly failed: readonly {
    readonly deploymentId: string;
    readonly result: Extract<ResumeResult, { readonly ok: false }>;
  }[];
}

/** 所有者回来后一键恢复：因休眠暂停的部署全部恢复（spec §5）。 */
export async function resumeDormantDeployments(deps: DeploymentDeps): Promise<ResumeDormantResult> {
  const dormant = deps.deployments
    .listActive()
    .filter(
      (item) => item.mode === "paper" && item.status === "paused" && item.pauseReason === "dormant",
    );
  const resumed: Deployment[] = [];
  const failed: ResumeDormantResult["failed"][number][] = [];
  for (const deployment of dormant) {
    const result = await resumeDeployment(deps, deployment.id);
    if (result.ok) resumed.push(result.deployment);
    else failed.push({ deploymentId: deployment.id, result });
  }
  return { resumed, failed };
}
