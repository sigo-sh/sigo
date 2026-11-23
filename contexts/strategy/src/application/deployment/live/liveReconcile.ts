import type { EngineSnapshot } from "../../../domain/engine/session";
import type { Deployment, DeploymentEvent } from "../../../domain/entities/deployment";
import type { LiveAccountFill } from "../../../domain/live/account";
import { lookupCloid, resolveUnknownWrite } from "../../../domain/live/faults";
import { LiveLedger } from "../../../domain/live/ledger";
import { reconcileLiveFills } from "../../../domain/live/reconcile";
import {
  isLiveIdle,
  nextDrift,
  type LiveState,
  type LiveUnknownWrite,
} from "../../../domain/live/state";
import { saveAndNotify, type DeploymentDeps } from "../deps";
import type { LiveDeploymentDeps } from "./liveTrading";

// 实盘对账的共用部分（SIGLA-2045 / SIGLA-2048，spec §11.5）：分钟对账、收盘推进、停止、恢复都从这里拉 HL 成交明细与资金费记账。
// 本部署的单子解释不了的成交攒进 `manualFills`（仓位偏差记进账本时回放）；发现本账户被强平就报给调用方停止部署。结果不明的写
// 先按 cloid 查清（SIGLA-2049）。

/** 委托绑定的主账户：启动时存进部署；旧快照没有就向 Bot 取一次。 */
export async function masterOf(live: LiveDeploymentDeps, state: LiveState): Promise<string | null> {
  return state.master ?? (await live.gateway.readiness(live.owner)).masterAddress;
}

/** 把账本写回快照：引擎账户投影与实盘状态一起换。 */
export function withLedger(
  snapshot: EngineSnapshot,
  state: LiveState,
  ledger: LiveLedger,
  patch: Partial<LiveState>,
): EngineSnapshot {
  return {
    ...snapshot,
    ledger: ledger.accountSnapshot(),
    live: { ...state, ...patch, ledger: ledger.snapshot() },
  };
}

export interface LiveAccountHistory {
  readonly events: DeploymentEvent[];
  /** 攒到现在、还没回放进账本的手动成交（已有的加上这次新发现的）。 */
  readonly manualFills: readonly LiveAccountFill[];
  /** 本部署的仓位被强平了：部署要停止。 */
  readonly liquidated: boolean;
  /** 交易所上的保底止损成交了（SIGLA-2270）：等于回撤上限触发，部署要停止。 */
  readonly floorHit: boolean;
}

/** 拉两个游标以来的成交明细与资金费，按时间线记进账本；`manualFills` 是之前攒下的手动成交。 */
export async function pullAccountHistory(
  live: LiveDeploymentDeps,
  master: string,
  deployment: Deployment,
  manualFills: readonly LiveAccountFill[],
  ledger: LiveLedger,
): Promise<LiveAccountHistory> {
  const { fillCursor, fundingCursor } = ledger.snapshot();
  const [fills, funding] = await Promise.all([
    live.accounts.fills(master, fillCursor?.time ?? deployment.startedAt),
    live.accounts.funding(master, (fundingCursor ?? deployment.startedAt) + 1),
  ]);
  const result = reconcileLiveFills(ledger, {
    master,
    coin: deployment.config.coin,
    fills,
    funding,
  });
  return {
    events: result.events,
    manualFills: [...manualFills, ...result.unexplained],
    liquidated: result.liquidated,
    floorHit: result.floorHit,
  };
}

/** 对过账的快照；被强平、或保底止损成交了（按回撤上限）时调用方要停止部署（`stopLiveOnRisk`）。 */
export interface LiveReconciled {
  readonly snapshot: EngineSnapshot;
  readonly liquidated: boolean;
  readonly floorHit: boolean;
}

/**
 * 收盘对账（每根求值之前，以及停止、恢复之前）：拉成交明细与整点资金费，把回执没带的手续费、资金费补进账本，脚本按权益比例
 * 下单时用的是真实权益（spec §11.5）。仓位偏差平常是分钟对账的事；空闲部署没有分钟对账（SIGLA-2269），收盘求值之前传
 * `checkIdleDrift` 读一次该币仓位：空闲时账本上没有本部署的单子，对不上就不是成交晚到，直接报偏差（`nextDrift` 的
 * `immediate`，暂停交给调用方）；对上了，两根之间手动开了又平的成交清掉（同分钟对账）。落库后返回。
 */
export async function reconcileLiveAtClose(
  deps: DeploymentDeps,
  deployment: Deployment,
  snapshot: EngineSnapshot,
  options: { readonly checkIdleDrift?: boolean } = {},
): Promise<LiveReconciled> {
  const live = deps.live;
  const state = snapshot.live;
  if (live === undefined || state === undefined)
    return { snapshot, liquidated: false, floorHit: false };
  const master = await masterOf(live, state);
  if (master === null) return { snapshot, liquidated: false, floorHit: false };
  const checkDrift = options.checkIdleDrift === true && isLiveIdle(state);
  const now = deps.now();
  const ledger = new LiveLedger(state.ledger);
  const clarified = await clarifyUnknownWrites(live, master, state, ledger, now);
  const pulled = await pullAccountHistory(live, master, deployment, clarified.manualFills, ledger);
  const events = [...clarified.events, ...pulled.events];
  let unsettled = { manualFills: pulled.manualFills, unknownWrites: clarified.unknownWrites };
  let patch: Partial<LiveState> = { master };
  if (checkDrift && !pulled.liquidated) {
    const actual = await live.accounts.openPosition(master, deployment.config.coin);
    const next = nextDrift(undefined, actual, ledger.signedSize(), now, {
      pulled: true,
      immediate: true,
    });
    if (next.reported === null) unsettled = { ...unsettled, manualFills: [] };
    else events.push(next.reported);
    if (next.drift !== undefined) patch = { ...patch, drift: next.drift };
  }
  const next = withLedger(snapshot, withUnsettled(state, unsettled), ledger, patch);
  saveAndNotify(deps, { deployment, change: { snapshot: next, events, equity: null } });
  return { snapshot: next, liquidated: pulled.liquidated, floorHit: pulled.floorHit };
}

/**
 * 结果不明的写逐笔查清（SIGLA-2049）：能按 cloid 查的向 HL 查（`orderStatus`，权重 2），结果记进账本（`resolveUnknownWrite`）。
 * 返回事件、还没查清的写、以及（查清的单子认领走自己的成交后）剩下的手动成交。
 */
export async function clarifyUnknownWrites(
  live: LiveDeploymentDeps,
  master: string,
  state: LiveState,
  ledger: LiveLedger,
  now: number,
): Promise<{
  readonly events: DeploymentEvent[];
  readonly unknownWrites: readonly LiveUnknownWrite[];
  readonly manualFills: readonly LiveAccountFill[];
}> {
  const events: DeploymentEvent[] = [];
  const left: LiveUnknownWrite[] = [];
  let manualFills = state.manualFills ?? [];
  for (const unknown of state.unknownWrites ?? []) {
    const cloid = lookupCloid(unknown);
    const status = cloid === null ? null : await live.accounts.orderStatus(master, cloid);
    const result = resolveUnknownWrite(ledger, { unknown, status, manualFills, now });
    if (!result.resolved) left.push(unknown);
    else {
      events.push(...result.events);
      manualFills = result.manualFills;
    }
  }
  return { events, unknownWrites: left, manualFills };
}

/** 去掉偏差记录与攒下的手动成交（偏差清掉、记进账本之后）。 */
export function withoutDrift(state: LiveState): LiveState {
  const { drift: _drift, manualFills: _manualFills, ...settled } = state;
  return settled;
}

/** 换掉还没了结的东西——攒着的手动成交、结果不明的写；空的就不留这个字段。 */
export function withUnsettled(
  state: LiveState,
  unsettled: {
    readonly manualFills: readonly LiveAccountFill[];
    readonly unknownWrites: readonly LiveUnknownWrite[];
  },
): LiveState {
  const { manualFills: _manualFills, unknownWrites: _unknownWrites, ...rest } = state;
  return {
    ...rest,
    ...(unsettled.manualFills.length === 0 ? {} : { manualFills: unsettled.manualFills }),
    ...(unsettled.unknownWrites.length === 0 ? {} : { unknownWrites: unsettled.unknownWrites }),
  };
}

/**
 * 再记下几笔结果不明的写（接在还没查清的后面）。同一个幂等键只记一次：紧接着重发同一笔（比如换版本撤单不明后随即暂停又撤
 * 一次），Bot 按幂等键回的是同一个结果。
 */
export function withUnknownWrites(
  state: LiveState,
  unknownWrites: readonly LiveUnknownWrite[],
): LiveState {
  const keyOf = (unknown: LiveUnknownWrite) => JSON.stringify(unknown.write.request.key);
  const recorded = state.unknownWrites ?? [];
  const seen = new Set(recorded.map(keyOf));
  return withUnsettled(state, {
    manualFills: state.manualFills ?? [],
    unknownWrites: [...recorded, ...unknownWrites.filter((unknown) => !seen.has(keyOf(unknown)))],
  });
}
