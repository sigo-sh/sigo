import BigNumber from "bignumber.js";

import { liveDeploymentCount } from "../../../domain/deployment/lifecycle";
import type { EngineSnapshot } from "../../../domain/engine/session";
import type {
  Deployment,
  DeploymentEvent,
  PauseReason,
  StopReason,
} from "../../../domain/entities/deployment";
import { exitSide } from "../../../domain/ledger/exitOrders";
import type { LiveAccountPosition } from "../../../domain/live/account";
import { delegationHealth, type DelegationHealth } from "../../../domain/live/delegation";
import { faultPauseReason, unknownWriteOf } from "../../../domain/live/faults";
import { emptyLiveLedger, LiveLedger } from "../../../domain/live/ledger";
import { keyLiveActions, type LivePlannedAction } from "../../../domain/live/planner";
import { applyLiveReceipt } from "../../../domain/live/receipts";
import { bookLiveDrift, riskStopOf } from "../../../domain/live/reconcile";
import type { LiveState, LiveUnknownWrite } from "../../../domain/live/state";
import { reportDeployments, saveAndNotify, type DeploymentDeps } from "../deps";
import { reconcileLiveAtClose, withLedger, withoutDrift, withUnknownWrites } from "./liveReconcile";
import { submitLiveWrite, type LiveKillSwitchPauseResult } from "./liveTrading";

// 实盘部署的生命周期（SIGLA-2047，spec §11.6）：暂停、恢复、换版本、停止二选一、回撤上限；仓位偏差暂停与恢复时的二选一、
// 被强平停止（SIGLA-2048，spec §11.5）。撤单与平仓经 Bot 写管线，幂等键带 `source: "lifecycle"`、取操作那一刻。交易所上的
// 离场单不依赖委托 key，暂停期间照常保护仓位。

/** 停止平仓那笔的单子 id：推送据此不推「已平仓」（是用户刚点的，回撤上限另推「已停止」）。 */
const STOP_ORDER_ID = "deployment_stop";
/** 暂停 / 换版本 / 停止撤开仓单时记在 `live_write` 上的单子 id。 */
const LIFECYCLE_ORDER_ID = "deployment_lifecycle";

function liveStateOf(deployment: Deployment, snapshot: EngineSnapshot): LiveState {
  return (
    snapshot.live ?? { ledger: emptyLiveLedger(deployment.config.initialCapital), pending: null }
  );
}

/** 撤掉本部署挂着的开仓单（限价开仓没成交的部分）；没有就不发。 */
function cancelEntries(ledger: LiveLedger, coin: string): LivePlannedAction[] {
  const oids = ledger.restingOids(["entry"]);
  if (oids.length === 0) return [];
  return [{ action: { kind: "cancel", coin, oids }, intentId: LIFECYCLE_ORDER_ID, reason: null }];
}

/**
 * 一次生命周期操作里的写：同一时刻、序号递增，按回执记账。结果不明之后不再提交，记下那一笔（`unknownWrites`，部署按结果不明
 * 暂停、每分钟按 cloid 查清，SIGLA-2049）。被拒、部分成交只留 `live_write` 回执记录，不推「信号被拒」「部分成交」：用户操作的
 * 结果随响应返回，回撤上限另推「已停止」。
 */
function lifecycleWrites(deps: DeploymentDeps, deployment: Deployment, ledger: LiveLedger) {
  const live = deps.live;
  // 有实盘部署就一定接了实盘依赖（DO 装配）；没接上是装配错误，不能当成撤单成功
  if (live === undefined) throw new Error("live trading deps are not wired");
  const now = deps.now();
  const events: DeploymentEvent[] = [];
  let seq = 0;
  const unknownWrites: LiveUnknownWrite[] = [];
  return {
    events,
    unknownWrites,
    async submit(actions: readonly LivePlannedAction[]): Promise<void> {
      const writes = keyLiveActions(actions, {
        deploymentId: deployment.id,
        barOpenTime: now,
        seq,
        source: "lifecycle",
        coin: deployment.config.coin,
        leverage: deployment.config.leverage,
        equity: ledger.equity(deployment.lastClose).toFixed(),
      });
      seq += writes.length;
      for (const write of writes) {
        if (unknownWrites.length > 0) return;
        const outcome = await submitLiveWrite(live, write.request);
        events.push(
          ...applyLiveReceipt(ledger, write, outcome, now).filter(
            (event) => event.kind !== "rejected_signal" && event.kind !== "partial_fill",
          ),
        );
        const unknown = unknownWriteOf(write, outcome, now);
        if (unknown !== null) unknownWrites.push(unknown);
      }
    },
  };
}

/** 记下恢复时刻（见 `LiveState.resumedAt`）；连续被拒重新计数（同连续出错，SIGLA-2049）。 */
export function markLiveResumed(
  deployment: Deployment,
  snapshot: EngineSnapshot,
  now: number,
): EngineSnapshot {
  const { rejections: _rejections, ...state } = liveStateOf(deployment, snapshot);
  return { ...snapshot, live: { ...state, resumedAt: now } };
}

/** 生命周期写的结果：记过账的快照（结果不明的写已记下）、事件、有没有结果不明的写。 */
export interface LiveLifecycleOutcome {
  readonly snapshot: EngineSnapshot;
  readonly events: DeploymentEvent[];
  /** 这次的写有结果不明的（部署要按结果不明暂停，SIGLA-2049）。 */
  readonly unknown: boolean;
}

/** 撤掉本部署未成交的开仓单（暂停、换版本、暂停中查清的挂单），按回执记账。 */
export async function cancelLiveEntries(
  deps: DeploymentDeps,
  deployment: Deployment,
  snapshot: EngineSnapshot,
): Promise<LiveLifecycleOutcome> {
  const state = liveStateOf(deployment, snapshot);
  const ledger = new LiveLedger(state.ledger);
  const writes = lifecycleWrites(deps, deployment, ledger);
  await writes.submit(cancelEntries(ledger, deployment.config.coin));
  return {
    snapshot: withLedger(snapshot, withUnknownWrites(state, writes.unknownWrites), ledger, {}),
    events: writes.events,
    unknown: writes.unknownWrites.length > 0,
  };
}

/**
 * 暂停（用户点的、仓位偏差、连续出错 / 被拒、下单结果不明、委托快到期 / 失效）：不再求值、不发新单——撤掉未成交的开仓单，正好
 * 没下完的那根剩下的单也不再发；持仓和交易所上的离场单保留。用户暂停时撤单结果不明，改按结果不明暂停（推送、查清前不能
 * 恢复，SIGLA-2049）。委托失效时撤不了单，一笔都不发，推送提醒所有者手动撤（SIGLA-2050）。实盘不因所有者休眠暂停（spec §11.6）。
 */
export async function pauseLiveDeployment(
  deps: DeploymentDeps,
  deployment: Deployment,
  snapshot: EngineSnapshot,
  requested: Exclude<PauseReason, "dormant">,
): Promise<Deployment> {
  // 委托已失效：写不了，不撤单（推送提醒所有者手动撤，SIGLA-2050）
  const cancelled =
    requested === "delegation_revoked"
      ? { snapshot, events: [], unknown: false }
      : await cancelLiveEntries(deps, deployment, snapshot);
  // 用户暂停、kill switch 暂停时撤开仓单结果不明：改按结果不明暂停（查清前不能恢复，横幅也不会说成「已撤」）
  const reason =
    (requested === "user" || requested === "kill_switch") && cancelled.unknown
      ? "unknown"
      : requested;
  const paused: Deployment = { ...deployment, status: "paused", pauseReason: reason };
  // 那根还没下完的单不再发（暂停 = 不发新单，SIGLA-2049）；分钟对账照常补挂离场单
  const state = cancelled.snapshot.live!;
  saveAndNotify(deps, {
    deployment: paused,
    change: {
      snapshot: { ...cancelled.snapshot, live: { ...state, pending: null } },
      events: [...cancelled.events, { kind: "paused", time: deps.now(), reason }],
      equity: null,
    },
  });
  return paused;
}

/** Bot 那边此刻的状况：委托怎么样（SIGLA-2050）、kill switch 拉没拉（SIGLA-2051）。 */
export interface LiveBotStatus {
  readonly delegation: DelegationHealth;
  readonly killSwitch: boolean;
  /** 所有者在 Bot 里设的每分钟 action 上限：收盘开仓按它排队（SIGLA-2342）。 */
  readonly perMinuteActionLimit: number;
}

/**
 * 问 Bot（`readiness`，内部 RPC、不占 HL 权重）。问不到就抛：Bot 不可用时写本来就发不出去，交给调用方的重试 / 失败记录。顺带报运行中 +
 * 暂停中的实盘部署数（SIGLA-2152，spec §12 第 9 条）：Bot 的委托续期提醒据此注明依赖它的部署数。
 */
export async function readBotStatus(deps: DeploymentDeps): Promise<LiveBotStatus> {
  const live = deps.live;
  if (live === undefined) throw new Error("live trading deps are not wired");
  const liveDeployments = liveDeploymentCount(deps.deployments.listActive());
  const readiness = await live.gateway.readiness(live.owner, { liveDeployments });
  return {
    delegation: delegationHealth(readiness.delegation, deps.now()),
    killSwitch: readiness.policy.killSwitch,
    perMinuteActionLimit: readiness.policy.perMinuteActionLimit,
  };
}

/**
 * Bot 拉下 kill switch 那一刻通知过来（SIGLA-2051，经 `StrategyRpc`）：先问 Bot 确认确实拉着（通知可能晚到、所有者可能已经解除），
 * 再把运行中的实盘部署全部暂停（撤掉未成交的开仓单，持仓与离场单不动，推送）。已经暂停的不改原因。通知没到的，分钟对账 / 收盘推进
 * 问 `readiness` 时一样会暂停。
 */
export async function pauseLiveForKillSwitch(
  deps: DeploymentDeps,
): Promise<LiveKillSwitchPauseResult> {
  const running = deps.deployments
    .listActive()
    .filter((deployment) => deployment.mode === "live" && deployment.status === "running");
  if (running.length === 0 || !(await readBotStatus(deps)).killSwitch) return { paused: 0 };
  let paused = 0;
  let failure: Error | null = null;
  // 一个部署暂停失败（Bot 抛异常）不挡别的；失败的那个留给分钟对账 / 收盘兜底，整次照样把错误抛回去记日志
  for (const deployment of running) {
    const snapshot = deps.deployments.snapshot(deployment.id);
    if (snapshot?.live === undefined) continue;
    // 原因按同一套先后定：结果不明、仓位偏差在 kill switch 前面（恢复前要先查清 / 二选一）
    const reason =
      faultPauseReason(deployment.consecutiveErrors, snapshot.live, { killSwitch: true }) ??
      "kill_switch";
    try {
      await pauseLiveDeployment(deps, deployment, snapshot, reason);
      paused += 1;
    } catch (error) {
      failure ??= error instanceof Error ? error : new Error("kill switch pause failed");
    }
  }
  if (failure !== null) throw failure;
  return { paused };
}

/** 停止时仓位怎么处理（spec §11.6）：`close` 市价平仓并撤掉本部署全部挂单；`keep` 交给所有者，离场单留在交易所。 */
export type LiveStopPosition = "close" | "keep";

/**
 * 停止前的撤单与平仓：两种都先撤未成交的开仓单（停止后没人对账，之后成交会变成没人管的仓位）。`close` 再市价只减仓平掉
 * 本部署的仓位，平干净后撤掉追踪止损与只减仓挂单——仓位级止盈止损在仓位清零时由 HL 自动撤（spike FINDINGS §2，
 * `reduceOnlyCanceled`），追踪止损没实测过，显式撤。没平干净时离场单原样留着继续保护仓位。撤单失败也照样往下平仓：
 * 都是降风险的写。返回还剩下什么（由调用方决定停不停）。
 */
async function closeOutLive(
  deps: DeploymentDeps,
  deployment: Deployment,
  snapshot: EngineSnapshot,
  position: LiveStopPosition,
  /** 委托 key 还能签（失效时一笔都不发，SIGLA-2050）。 */
  writable = true,
): Promise<
  LiveLifecycleOutcome & {
    /** 选了平仓但仓位没平干净。 */
    readonly positionLeft: boolean;
    /** 开仓单没撤掉（被拒或结果不明）。 */
    readonly entriesLeft: boolean;
  }
> {
  const state = liveStateOf(deployment, snapshot);
  const ledger = new LiveLedger(state.ledger);
  const { coin } = deployment.config;
  const settled = await settleToExchangeShare(deps, deployment, state, ledger);
  const writes = lifecycleWrites(deps, deployment, ledger);
  if (writable) await writes.submit(cancelEntries(ledger, coin));
  const held = ledger.snapshot().position;
  if (writable && position === "close" && held !== null) {
    const leftovers = ledger.restingOids(["trailing", "close"]);
    await writes.submit([
      {
        action: {
          kind: "order",
          coin,
          side: exitSide(held.direction),
          size: held.size,
          type: "ioc",
          limitPx: null,
          reduceOnly: true,
        },
        intentId: STOP_ORDER_ID,
        reason: null,
      },
    ]);
    if (ledger.snapshot().position === null && leftovers.length > 0)
      await writes.submit([
        {
          action: { kind: "cancel", coin, oids: leftovers },
          intentId: STOP_ORDER_ID,
          reason: null,
        },
      ]);
  }
  if (writable && ledger.snapshot().position === null) {
    await writes.submit(
      ledger.snapshot().orders.flatMap((order) =>
        order.takeProfitTier === undefined
          ? []
          : [
              {
                action: { kind: "cancel", coin, oids: [order.oid] },
                intentId: order.intentId,
                reason: null,
              },
            ],
      ),
    );
  }
  return {
    snapshot: withLedger(snapshot, withUnknownWrites(state, writes.unknownWrites), ledger, {}),
    events: [...settled, ...writes.events],
    unknown: writes.unknownWrites.length > 0,
    positionLeft: position === "close" && ledger.snapshot().position !== null,
    entriesLeft: ledger.restingOids(["entry"]).length > 0,
  };
}

/**
 * 有仓位偏差时停止，先把账本对到交易所上本部署还剩的那份（SIGLA-2048）：本部署记录的仓位里交易所上已经没有的部分，是被手动
 * 平掉的（或手动减仓后又被强平），按攒下的手动成交以 HL 价格补记（`bookLiveDrift`）；所有者手动加的部分仍归所有者，不去平它。
 * 没有偏差、也没攒下手动成交时不读交易所。
 */
async function settleToExchangeShare(
  deps: DeploymentDeps,
  deployment: Deployment,
  state: LiveState,
  ledger: LiveLedger,
): Promise<DeploymentEvent[]> {
  const recorded = ledger.signedSize();
  const manualFills = state.manualFills ?? [];
  // 手动减仓与强平可能在同一分钟里，那时偏差还没记下，只有攒下的手动成交
  const drifted = state.drift !== undefined || manualFills.length > 0;
  if (deps.live === undefined || !drifted || state.master === undefined || recorded.isZero())
    return [];
  const actual = new BigNumber(
    await (deps.live.stopAccounts ?? deps.live.accounts).positionSize(
      state.master,
      deployment.config.coin,
    ),
  );
  // 同向取两者小的那个；交易所上空仓或反向，本部署那份已经没了
  const share =
    !actual.isZero() && actual.isNegative() === recorded.isNegative()
      ? BigNumber.min(recorded.abs(), actual.abs()).times(recorded.isNegative() ? -1 : 1)
      : new BigNumber(0);
  if (share.eq(recorded)) return [];
  return bookLiveDrift(ledger, {
    manualFills,
    target: { size: share.toFixed(), entryPrice: ledger.snapshot().position?.entryPrice ?? null },
    time: deps.now(),
  });
}

export type LiveStopResult =
  | { readonly ok: true; readonly deployment: Deployment }
  /**
   * 不停止（2026-11-07 大佬裁决），部署保持原状、已成交的部分照常记账：`close_failed` 选了平仓但没平干净（被拒、结果不明或
   * 只成交一部分），离场单还在交易所上保护仓位；`cancel_failed` 开仓单没撤掉，停止后成交会变成没人管的仓位。
   */
  | { readonly ok: false; readonly error: "close_failed" | "cancel_failed" };

/** 用户停止（运行中或暂停中都行）：先对一次账，再按 `position` 平仓或交给所有者。 */
export async function stopLiveDeployment(
  deps: DeploymentDeps,
  deployment: Deployment,
  snapshot: EngineSnapshot,
  position: LiveStopPosition,
): Promise<LiveStopResult> {
  const reconciled = await reconcileLiveAtClose(deps, deployment, snapshot);
  // 委托失效（SIGLA-2050）：一笔都发不出去。保留持仓照样停，开仓单连同仓位交给所有者（推送已提醒手动撤）；平仓平不了
  const writable = (await readBotStatus(deps)).delegation !== "revoked";
  // 对账时发现已经被强平：按被强平停止（剩下的仓位平掉，平不掉也停），推「被强平」；保底止损已经成交：按回撤上限停止
  //（SIGLA-2270）
  const risk = riskStopOf(reconciled);
  const reason = risk ?? "user";
  const closed = await closeOutLive(
    deps,
    deployment,
    reconciled.snapshot,
    risk === null ? position : "close",
    writable,
  );
  if (reason === "user" && (closed.positionLeft || (writable && closed.entriesLeft))) {
    saveAndNotify(deps, {
      deployment,
      change: { snapshot: closed.snapshot, events: closed.events, equity: null },
    });
    // 撤单或平仓结果不明：不停止，按结果不明暂停（SIGLA-2049）
    if (closed.unknown && deployment.status === "running")
      await pauseLiveDeployment(deps, deployment, closed.snapshot, "unknown");
    return { ok: false, error: closed.positionLeft ? "close_failed" : "cancel_failed" };
  }
  await saveStopped(deps, deployment, closed, reason);
  return { ok: true, deployment: stoppedLive(deployment, reason, deps.now()) };
}

function stoppedLive(deployment: Deployment, reason: StopReason, now: number): Deployment {
  return {
    ...deployment,
    status: "stopped",
    pauseReason: null,
    stopReason: reason,
    stoppedAt: now,
    nextRunAt: null,
  };
}

async function saveStopped(
  deps: DeploymentDeps,
  deployment: Deployment,
  closed: { readonly snapshot: EngineSnapshot; readonly events: readonly DeploymentEvent[] },
  reason: StopReason,
): Promise<void> {
  const now = deps.now();
  saveAndNotify(deps, {
    deployment: stoppedLive(deployment, reason, now),
    change: {
      snapshot: closed.snapshot,
      events: [...closed.events, { kind: "stopped", time: now, reason }],
      equity: null,
    },
  });
  // 停止落库后让执行环境把名册里的部署作废（SIG-90）：之后它的写一律被拒。不可达只留痕——停止已经成立，名册的 live 行没有别的入口能再下单
  //（部署已 stopped，strategy 不再提交）；所有者也可在手机上直接撤销。
  try {
    if (deps.live !== undefined)
      await deps.live.gateway.retireDeployment(deps.live.owner, deployment.id);
  } catch {
    console.error(JSON.stringify({ event: "live_retire_failed", reason: "stopped" }));
  }
}

/**
 * 风控停止：收盘权益回撤到上限（spec §11.2），或被强平（spec §11.5，强平成交已在对账时记进账本）。市价平掉剩下的仓位、撤单并
 * 停止，推「已停止」/「被强平」。没平干净、开仓单没撤掉也停——不再交易，剩下的仓位、开仓单连同交易所上的离场单交给所有者
 *（2026-11-07 大佬裁决，被强平同理）；委托失效时一笔都不发，同样停止、交给所有者（SIGLA-2050）。Bot 抛异常时整根收盘 30 秒
 * 后重试，会重新判回撤、重新平仓。停止后向采集 DO 报一次。
 */
export async function stopLiveOnRisk(
  deps: DeploymentDeps,
  deployment: Deployment,
  snapshot: EngineSnapshot,
  reason: Extract<StopReason, "drawdown" | "liquidated">,
  delegation: DelegationHealth,
): Promise<void> {
  const closed = await closeOutLive(deps, deployment, snapshot, "close", delegation !== "revoked");
  await saveStopped(deps, deployment, closed, reason);
  await reportDeployments(deps);
}

/** 下单结果不明、还没查清（SIGLA-2049）：不能恢复，分钟对账按 cloid 查清后才行。 */
export interface LiveOutcomeUnknown {
  readonly ok: false;
  readonly error: "outcome_unknown";
}

/** 仓位偏差没清掉时恢复要所有者二选一（spec §11.5）：带上两边的仓位，并排给所有者看。 */
export interface LivePositionDrift {
  readonly ok: false;
  readonly error: "position_drift";
  /** 部署记录的仓位。 */
  readonly recorded: LiveAccountPosition;
  /** 交易所上的实际仓位。 */
  readonly actual: LiveAccountPosition;
}

/** 有仓位偏差时恢复的选择：`actual` = 按交易所上的实际仓位继续。另一个选择是停止，走停止接口（照常二选一）。 */
export type LiveDriftChoice = "actual";

/**
 * 恢复前处理报过的仓位偏差（SIGLA-2048，spec §11.5）：先对一次账、读交易所上的仓位。已经对上了就照常恢复；还对不上时，没选
 * 「按实际仓位继续」返回 `position_drift` 和两边的仓位，选了就把能解释偏差的手动成交按 HL 价格与手续费回放进账本、残差对齐到
 * 交易所（`bookLiveDrift`）。对账时发现被强平：直接停止。返回接着恢复用的快照与要一起写下的事件（不落库）。
 */
export async function resolveLiveDrift(
  deps: DeploymentDeps,
  deployment: Deployment,
  snapshot: EngineSnapshot,
  driftChoice: LiveDriftChoice | undefined,
): Promise<
  | { readonly ok: true; readonly snapshot: EngineSnapshot; readonly events: DeploymentEvent[] }
  | LivePositionDrift
  | { readonly ok: false; readonly error: "deployment_stopped" }
> {
  const live = deps.live;
  if (live === undefined || snapshot.live?.drift?.reported !== true)
    return { ok: true, snapshot, events: [] };
  const reconciled = await reconcileLiveAtClose(deps, deployment, snapshot);
  const risk = riskStopOf(reconciled);
  if (risk !== null) {
    // 恢复前已确认委托能用（`newRiskBlockedBy`）；保底止损成交了按回撤上限停止（SIGLA-2270）
    await stopLiveOnRisk(deps, deployment, reconciled.snapshot, risk, "valid");
    return { ok: false, error: "deployment_stopped" };
  }
  const state = reconciled.snapshot.live!;
  if (state.master === undefined) return { ok: true, snapshot: reconciled.snapshot, events: [] };
  const actual = await live.accounts.openPosition(state.master, deployment.config.coin);
  const ledger = new LiveLedger(state.ledger);
  const manualFills = state.manualFills ?? [];
  const settled = withoutDrift(state);
  if (ledger.signedSize().eq(actual.size))
    return { ok: true, snapshot: withLedger(reconciled.snapshot, settled, ledger, {}), events: [] };
  if (driftChoice !== "actual") {
    const recorded = ledger.snapshot().position;
    return {
      ok: false,
      error: "position_drift",
      recorded: { size: ledger.signedSize().toFixed(), entryPrice: recorded?.entryPrice ?? null },
      actual,
    };
  }
  const events = bookLiveDrift(ledger, { manualFills, target: actual, time: deps.now() });
  return { ok: true, snapshot: withLedger(reconciled.snapshot, settled, ledger, {}), events };
}
