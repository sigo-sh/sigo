import type { IntrabarOutcome } from "../engine/intrabar";
import {
  closeOutEngine,
  pauseEngine,
  type EngineSnapshot,
  type StepOutcome,
} from "../engine/session";
import {
  deploymentEvents,
  type Deployment,
  type DeploymentEvent,
  type DeploymentTransition,
  type PauseReason,
  type StopReason,
} from "../entities/deployment";
import type { ClosedTrade } from "../ledger/records";
import type { ArchiveCandle, MarketSpec } from "../value-objects/marketData";
import { TIMEFRAME_MS } from "../value-objects/timeframe";
import { ENGINE_VERSION } from "../value-objects/versions";
import { drawdownBreached, MAX_CONSECUTIVE_ERRORS, nextPeakEquity } from "./lifecycle";
import { nextRunAfter } from "./schedule";

// 模拟部署的状态转换（spec §5，SIGLA-1879）：纯函数，输入部署与引擎快照，输出新的部署与要写下的变化。用例只负责取数、
// 跑引擎、落库与推送。

/** 暂停一个运行中的部署（用户 / 连续出错 / 所有者休眠）：之后只走账本，不再开新仓。 */
export function pausedDeployment(
  deployment: Deployment,
  snapshot: EngineSnapshot,
  reason: PauseReason,
  time: number,
): DeploymentTransition {
  return {
    deployment: { ...deployment, status: "paused", pauseReason: reason },
    change: {
      snapshot: pauseEngine(snapshot),
      events: [{ kind: "paused", time, reason }],
      equity: null,
    },
  };
}

/**
 * 停掉：仓位按给定价加滑点平掉、挂单全撤（引擎 `closeOutEngine`），记一条停止事件。用户停止与触到回撤上限自动停止共用。
 */
export function stoppedDeployment(
  deployment: Deployment,
  snapshot: EngineSnapshot,
  stop: {
    readonly market: MarketSpec;
    readonly price: string;
    readonly time: number;
    readonly reason: StopReason;
  },
): DeploymentTransition {
  const closed = closeOutEngine({
    config: deployment.config,
    market: stop.market,
    snapshot,
    price: stop.price,
    time: stop.time,
  });
  return {
    deployment: {
      ...deployment,
      status: "stopped",
      pauseReason: null,
      stopReason: stop.reason,
      stoppedAt: stop.time,
      nextRunAt: null,
    },
    change: {
      snapshot: closed.snapshot,
      events: [
        ...deploymentEvents({ ...closed, skippedOrders: [] }, null),
        { kind: "stopped", time: stop.time, reason: stop.reason },
      ],
      equity: closed.equity,
    },
  };
}

/** 强平已由账本结算：只清掉剩余挂单并归档，不再产生平仓成交或手续费。 */
function liquidatedDeployment(
  deployment: Deployment,
  snapshot: EngineSnapshot,
  trade: ClosedTrade,
  events: readonly DeploymentEvent[],
  market: MarketSpec,
): DeploymentTransition {
  const stopped = stoppedDeployment({ ...deployment, lastClose: trade.exitPrice }, snapshot, {
    market,
    price: trade.exitPrice,
    time: trade.exitTime,
    reason: "liquidated",
  });
  return {
    ...stopped,
    change: { ...stopped.change, events: [...events, ...stopped.change.events] },
  };
}

/**
 * 盘中触发成交（SIGLA-1878）：写下开盘成交的市价单与盘中平仓那笔，部署本身不变（游标、最高权益、出错计数都等收盘那一步；
 * 回撤上限按收盘权益判断）；强平例外，在强平成交时停止并归档。
 */
export function intrabarSettled(
  deployment: Deployment,
  outcome: Extract<IntrabarOutcome, { readonly kind: "exited" }>,
  market: MarketSpec,
): DeploymentTransition {
  const events = deploymentEvents(outcome, null);
  const liquidation = outcome.trades.find((trade) => trade.exitTrigger === "liquidation");
  if (liquidation !== undefined) {
    return liquidatedDeployment(deployment, outcome.snapshot, liquidation, events, market);
  }
  return {
    deployment,
    change: { snapshot: outcome.snapshot, events, equity: null },
  };
}

export interface SettledBar {
  readonly before: Deployment;
  readonly candle: ArchiveCandle;
  readonly mode: "trade" | "warmup";
  readonly outcome: StepOutcome;
  readonly market: MarketSpec;
  /** 引擎升级后第一次推进时的升级事件（排在这根的事件之后：它的时刻是推进那一刻，晚于这根）。 */
  readonly upgrade: DeploymentEvent | null;
}

/**
 * 一根推进完之后：游标前移；连续出错计数（只算运行中、交易的那根：暂停中不求值，启动前补上的预热根不算）——到 3 根自动暂停；
 * 每根交易的收盘权益更新最高权益，回撤到上限就按这根收盘价平仓、自动停止（停止时刻 = 这根收盘）。
 */
export function settledBar({
  before,
  candle,
  mode,
  outcome,
  market,
  upgrade,
}: SettledBar): DeploymentTransition {
  const close = candle.time + TIMEFRAME_MS[before.config.interval];
  const counted = before.status === "running" && mode === "trade";
  let deployment: Deployment = {
    ...before,
    cursor: candle.time,
    lastClose: candle.close,
    nextRunAt: nextRunAfter(candle.time, before.config.interval),
    engineVersion: ENGINE_VERSION,
    consecutiveErrors: !counted
      ? before.consecutiveErrors
      : outcome.error === null
        ? 0
        : before.consecutiveErrors + 1,
  };
  let change = {
    snapshot: outcome.snapshot,
    events: [
      ...deploymentEvents(outcome.events, outcome.error),
      ...(upgrade === null ? [] : [upgrade]),
    ],
    equity: outcome.events.equity,
  };
  const liquidation = outcome.events.trades.find((trade) => trade.exitTrigger === "liquidation");
  if (liquidation !== undefined) {
    return liquidatedDeployment(deployment, change.snapshot, liquidation, change.events, market);
  }
  if (counted && deployment.consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
    const paused = pausedDeployment(deployment, change.snapshot, "errors", close);
    deployment = paused.deployment;
    change = {
      ...change,
      snapshot: paused.change.snapshot,
      events: [...change.events, ...paused.change.events],
    };
  }
  const { equity } = change;
  if (equity === null) return { deployment, change };
  deployment = { ...deployment, peakEquity: nextPeakEquity(deployment.peakEquity, equity.equity) };
  const limit = deployment.maxDrawdownPct;
  if (limit === null || !drawdownBreached(deployment.peakEquity, equity.equity, limit)) {
    return { deployment, change };
  }
  const stopped = stoppedDeployment(deployment, change.snapshot, {
    market,
    price: candle.close,
    time: close,
    reason: "drawdown",
  });
  return {
    deployment: stopped.deployment,
    change: { ...stopped.change, events: [...change.events, ...stopped.change.events] },
  };
}
