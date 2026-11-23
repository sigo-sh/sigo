import type { EquityPoint } from "../domain/calculators/backtestSummary";
import { nextLiveSyncAt } from "../domain/deployment/schedule";
import {
  deploymentAccount,
  type Deployment,
  type DeploymentAccount,
  type DeploymentEvent,
} from "../domain/entities/deployment";
import type { Provenance } from "../domain/entities/strategy";
import type { IntrabarCheckRequest, IntrabarCheckResult } from "./archive/ports";
import { advanceDue, type AdvanceFailure } from "./deployment/advance";
import type { DeploymentDeps } from "./deployment/deps";
import { checkIntrabar } from "./deployment/intrabar";
import {
  muteDeployment,
  pauseDeployment,
  resumeDeployment,
  resumeDormantDeployments,
  switchDeploymentVersion,
  type DeploymentActionResult,
  type ResumeDormantResult,
  type ResumeResult,
  type SwitchVersionResult,
} from "./deployment/lifecycle";
import {
  pauseLiveForKillSwitch,
  type LiveDriftChoice,
  type LiveStopPosition,
  type LiveStopResult,
} from "./deployment/live/liveLifecycle";
import { liveDeploymentsToReconcileAfterStop } from "./deployment/live/liveReconcileAfterStop";
import {
  liveSettlementsOf,
  settledEvent,
  type SettledDeploymentEvent,
} from "./deployment/live/liveSettlements";
import { needsMinuteSync, syncLiveDeployments } from "./deployment/live/liveSync";
import type {
  LiveAccountReadBusy,
  LiveKillSwitchPauseResult,
  LivePhoneOnly,
  StrategySessionClient,
} from "./deployment/live/liveTrading";
import { startDeployment, type StartDeploymentResult } from "./deployment/start";
import { startLiveDeployment, type StartLiveDeploymentResult } from "./deployment/startLive";
import { stopDeployment, type StopDeploymentResult } from "./deployment/stop";
import {
  takePage,
  type CursorPage,
  type DeploymentEventsQuery,
  type DeploymentListQuery,
  type StartDeploymentRequest,
  type StartLiveDeploymentRequest,
} from "./requests";
import { deleteScript, type DeleteScriptResult, type ScriptNotFound } from "./strategyScripts";

// 模拟部署用例的入口（spec §5，SIGLA-1877 / SIGLA-1879 / SIGLA-1878）：启动、推进（alarm）、盘中检查、暂停、恢复、换版本、
// 静音、停止、查询。
// 规则分在 `deployment/` 下各文件。启动、推进、暂停、恢复、换版本、停止都要 await 沙箱或归档，DO 的输入闸挡不住交错——
// 同一所有者的部署操作排成一队（`createDeploymentRunner`），一个落完库再开始下一个。

export type { AdvanceFailure } from "./deployment/advance";
export type { DeploymentDeps } from "./deployment/deps";
export type {
  DeploymentActionResult,
  ResumeDormantResult,
  ResumeResult,
  RewarmResult,
  SwitchVersionResult,
} from "./deployment/lifecycle";
export type { StartDeploymentResult } from "./deployment/start";
export type { StopDeploymentResult } from "./deployment/stop";

/** 查询接口里带多少条最近的事件。 */
export const RECENT_DEPLOYMENT_EVENTS = 100;

export interface DeploymentView {
  readonly deployment: Deployment;
  readonly account: DeploymentAccount;
  readonly scriptName?: string;
  readonly versionNumber?: number;
  /** 最近的事件，新的在前。 */
  readonly events: readonly DeploymentEvent[];
  /** 部署上的全部引擎升级记录（按先后，各带这次升级的变更说明，spec §7）。 */
  readonly engineUpgrades: readonly DeploymentEvent[];
}

export interface DeploymentRunner {
  /** `provenance` 缺省 = 策略页上的所有者自己（SIGLA-2187）。 */
  start(
    request: StartDeploymentRequest,
    provenance?: Provenance | null,
  ): Promise<StartDeploymentResult>;
  startLive(
    request: StartLiveDeploymentRequest,
    client: StrategySessionClient,
    provenance?: Provenance | null,
  ): Promise<StartLiveDeploymentResult | ScriptNotFound>;
  deleteScript(scriptId: string): Promise<DeleteScriptResult>;
  /** 实盘按 `position` 二选一（缺省平仓）；模拟只有平仓。 */
  stop(
    deploymentId: string,
    position?: LiveStopPosition,
  ): Promise<StopDeploymentResult | LiveStopResult | LiveAccountReadBusy>;
  pause(deploymentId: string): Promise<DeploymentActionResult>;
  /** `client` 来自服务端签发的会话；实盘只接受手机。实盘有仓位偏差时 `driftChoice` 是所有者的选择（SIGLA-2048）。 */
  resume(
    deploymentId: string,
    client?: StrategySessionClient,
    driftChoice?: LiveDriftChoice,
  ): Promise<ResumeResult>;
  /** 所有者回来后一键恢复因休眠暂停的部署。 */
  resumeDormant(): Promise<ResumeDormantResult>;
  switchVersion(
    deploymentId: string,
    versionId: string,
    client?: StrategySessionClient,
  ): Promise<SwitchVersionResult | LivePhoneOnly>;
  mute(deploymentId: string, muted: boolean): Promise<DeploymentActionResult>;
  /** alarm：推进所有到点的部署。某个部署推进失败不挡别的。 */
  advance(): Promise<readonly AdvanceFailure[]>;
  /** 采集 DO 唤醒的盘中检查（SIGLA-1878）。 */
  intrabar(request: IntrabarCheckRequest): Promise<IntrabarCheckResult>;
  /** alarm：实盘部署的分钟对账（SIGLA-2045）。某个部署失败不挡别的。 */
  syncLive(): Promise<readonly AdvanceFailure[]>;
  /** Bot 拉下 kill switch 时通知过来（SIGLA-2051）：确认确实拉着，再暂停全部运行中的实盘部署。 */
  pauseLiveForKillSwitch(): Promise<LiveKillSwitchPauseResult>;
}

/** 所有者 DO 里的部署入口：所有改部署的操作排成一队，一个落完库再开始下一个。每个 DO 实例建一个。 */
export function createDeploymentRunner(deps: DeploymentDeps): DeploymentRunner {
  let queue: Promise<unknown> = Promise.resolve();
  function enqueue<T>(task: () => Promise<T> | T): Promise<T> {
    const run = queue.then(task);
    queue = run.catch(() => undefined);
    return run;
  }
  return {
    start: (request, provenance) => enqueue(() => startDeployment(deps, request, provenance)),
    startLive: (request, client, provenance) =>
      enqueue(() => startLiveDeployment(deps, request, client, provenance)),
    deleteScript: (scriptId) => enqueue(() => deleteScript(deps, scriptId)),
    stop: (deploymentId, position) => enqueue(() => stopDeployment(deps, deploymentId, position)),
    pause: (deploymentId) => enqueue(() => pauseDeployment(deps, deploymentId)),
    resume: (deploymentId, client, driftChoice) =>
      enqueue(() => resumeDeployment(deps, deploymentId, client, driftChoice)),
    resumeDormant: () => enqueue(() => resumeDormantDeployments(deps)),
    switchVersion: (deploymentId, versionId, client) =>
      enqueue(() => switchDeploymentVersion(deps, deploymentId, versionId, client)),
    mute: (deploymentId, muted) => enqueue(() => muteDeployment(deps, deploymentId, muted)),
    advance: () => enqueue(() => advanceDue(deps)),
    intrabar: (request) => enqueue(() => checkIntrabar(deps, request)),
    syncLive: () => enqueue(() => syncLiveDeployments(deps)),
    pauseLiveForKillSwitch: () => enqueue(() => pauseLiveForKillSwitch(deps)),
  };
}

function deploymentStrategy(
  repository: DeploymentDeps["repository"],
  deployment: Deployment,
): Pick<DeploymentListItem, "scriptName" | "versionNumber"> {
  const script = repository.getScript(deployment.scriptId, { includeDeleted: true });
  const version = repository.getVersion(deployment.versionId);
  if (script === null || version === null) throw new Error("deployment script or version missing");
  return { scriptName: script.name, versionNumber: version.number };
}

export function deploymentView(
  deps: Pick<DeploymentDeps, "deployments" | "repository">,
  deploymentId: string,
): DeploymentView | null {
  const deployment = deps.deployments.get(deploymentId);
  const snapshot = deps.deployments.snapshot(deploymentId);
  if (deployment === null || snapshot === null) return null;
  return {
    deployment,
    account: deploymentAccount(snapshot.ledger, deployment.lastClose),
    ...deploymentStrategy(deps.repository, deployment),
    events: deps.deployments
      .events(deploymentId, { limit: RECENT_DEPLOYMENT_EVENTS })
      .map(({ event }) => event),
    engineUpgrades: deps.deployments.eventsOfKind(deploymentId, "engine_upgraded"),
  };
}

/** 部署列表的一项：部署 + 按最近收盘价的账户（权益、持仓）+ 跑的是哪条策略的第几版（交易页的部署行，SIGLA-2055）。 */
export interface DeploymentListItem {
  readonly deployment: Deployment;
  readonly account: DeploymentAccount;
  readonly scriptName: string;
  readonly versionNumber: number;
}

/** 部署列表（新启动的在前）。 */
export function listDeployments(
  deps: Pick<DeploymentDeps, "deployments" | "repository">,
  query: DeploymentListQuery,
): CursorPage<DeploymentListItem> {
  const rows = deps.deployments.list({
    status: query.status,
    before: query.before,
    limit: query.limit + 1,
  });
  const page = takePage(rows, query.limit, (deployment) => deployment.id);
  return {
    items: page.items.map((deployment) => {
      const snapshot = deps.deployments.snapshot(deployment.id);
      if (snapshot === null) throw new Error("deployment snapshot missing");
      return {
        deployment,
        account: deploymentAccount(snapshot.ledger, deployment.lastClose),
        ...deploymentStrategy(deps.repository, deployment),
      };
    }),
    nextBefore: page.nextBefore,
  };
}

/**
 * 事件 + 它在部署内的编号（列表的 key，也是翻页游标的来源）。实盘的回执成交与平仓交易已换成 HL 实收，回执成交另带
 * `settlement`（暂记、部分成交，SIGLA-2054）。
 */
export type SequencedDeploymentEvent = SettledDeploymentEvent & { readonly seq: number };

/** 部署的事件（新的在前），可按种类筛；部署不存在 → null。 */
export function deploymentEvents(
  deps: Pick<DeploymentDeps, "deployments">,
  deploymentId: string,
  query: DeploymentEventsQuery,
): CursorPage<SequencedDeploymentEvent> | null {
  const deployment = deps.deployments.get(deploymentId);
  if (deployment === null) return null;
  const rows = deps.deployments.events(deploymentId, {
    kinds: query.kind,
    beforeSeq: query.before,
    limit: query.limit + 1,
  });
  const page = takePage(rows, query.limit, (row) => String(row.seq));
  const settlements = liveSettlementsOf(deps.deployments, deployment);
  return {
    items: page.items.map(({ seq, event }) => ({
      ...settledEvent(event, seq, settlements),
      seq,
    })),
    nextBefore: page.nextBefore,
  };
}

/** 权益曲线（时间升序）；部署不存在 → null。 */
export function deploymentEquity(
  deps: Pick<DeploymentDeps, "deployments">,
  deploymentId: string,
): EquityPoint[] | null {
  if (deps.deployments.get(deploymentId) === null) return null;
  return deps.deployments.equityCurve(deploymentId);
}

/** 所有者 DO 的 alarm 该拨到的时刻：名下活跃部署（运行中 + 暂停中）里最早的下一次推进；没有 → null。 */
export function nextDeploymentWake(
  deps: Pick<DeploymentDeps, "deployments" | "live" | "now">,
): number | null {
  const active = deps.deployments.listActive();
  const times = active
    // 实盘暂停中也按根醒来判回撤上限（SIGLA-2047）
    .filter((item) => item.mode === "paper" || deps.live?.enabled === true)
    .flatMap((item) => item.nextRunAt ?? []);
  // 不空闲的实盘部署（运行中 + 暂停中）每分钟对账一次（SIGLA-2045），全部空闲就只等收盘（SIGLA-2269）；刚停止、还有回执没
  // 对上实收的实盘部署，下一次分钟对账还在补对账窗口里就照样醒来（SIGLA-2322）
  const sync = nextLiveSyncAt(deps.now());
  if (
    active.some((item) => needsMinuteSync(deps, item)) ||
    liveDeploymentsToReconcileAfterStop(deps, sync).length > 0
  )
    times.push(sync);
  return times.length === 0 ? null : Math.min(...times);
}
