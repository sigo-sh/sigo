import BigNumber from "bignumber.js";

import type { Deployment, DeploymentEvent } from "../../../domain/entities/deployment";
import { isLiveOrderActive, type LiveOrderStatus } from "../../../domain/live/account";
import {
  ensureLiveExitOrders,
  reachedTrailingActivation,
  takeProfitRetryKey,
  waitsForReplacement,
} from "../../../domain/live/exits";
import { faultPauseReason, unknownWriteOf } from "../../../domain/live/faults";
import { nextFloorStop, type LiveFloorStop } from "../../../domain/live/floor";
import { LiveLedger, type LiveOrder } from "../../../domain/live/ledger";
import { keyLiveActions } from "../../../domain/live/planner";
import { applyLiveReceipt } from "../../../domain/live/receipts";
import { riskStopOf } from "../../../domain/live/reconcile";
import {
  isLiveIdle,
  nextDrift,
  type LiveState,
  type LiveUnknownWrite,
} from "../../../domain/live/state";
import { liveCloidOf } from "../../../domain/live/write";
import type { AdvanceFailure } from "../advance";
import { hasNewBreakoutFill, syncBreakoutEntries } from "../breakout/sync";
import { saveAndNotify, type DeploymentDeps } from "../deps";
import {
  cancelLiveEntries,
  pauseLiveDeployment,
  readBotStatus,
  stopLiveOnRisk,
  type LiveBotStatus,
} from "./liveLifecycle";
import {
  clarifyUnknownWrites,
  masterOf,
  pullAccountHistory,
  withLedger,
  withUnsettled,
} from "./liveReconcile";
import {
  liveDeploymentsToReconcileAfterStop,
  reconcileLiveAfterStop,
} from "./liveReconcileAfterStop";
import { submitLiveWrite, type LiveDeploymentDeps } from "./liveTrading";

// 实盘对账（SIGLA-2045，spec §11.5）：Bot 写管线只拿得到下单那一刻的回执，之后交易所上的成交（限价开仓、止盈止损、
// 追踪止损）与整点资金费由这里发现并记账。每分钟只读该币的仓位（`clearinghouseState`，权重 2）；和账本对不上、或者过了
// 整点该结资金费时，才拉成交明细与资金费（各权重 20）。运行中与暂停中的部署都对账：暂停时持仓与交易所上的离场单都还在。
// 空闲的部署（`isLiveIdle`：空仓、没有挂单）不对账，只在收盘求值之前对一次（SIGLA-2269）。
// 仓位偏差暂停、被强平停止（SIGLA-2048）也在这里发现；下单结果不明的那笔在这里按 cloid 查清（SIGLA-2049）；委托快到期、
// 被撤销也在这里发现（SIGLA-2050）。

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

/** 整点过后多久去拉资金费（HL 整点结算后入账需要一点时间）。 */
const FUNDING_SETTLE_MS = 5 * MINUTE_MS;
/** 已经报过的偏差多久重新核对一次（等晚到的成交把它对平）。 */
const DRIFT_RECHECK_MS = 5 * MINUTE_MS;

/** 已过了入账余量的最近一个整点。 */
function settledHour(now: number): number {
  const at = now - FUNDING_SETTLE_MS;
  return at - (at % HOUR_MS);
}

/** 持仓、且有一个新的整点还没主动检查过：该拉资金费了。 */
function fundingDue(
  ledger: LiveLedger,
  state: LiveState,
  deployment: Deployment,
  now: number,
): boolean {
  if (ledger.snapshot().position === null) return false;
  const checked = state.fundingCheckedHour ?? settledHour(deployment.startedAt + FUNDING_SETTLE_MS);
  return settledHour(now) > checked;
}

/**
 * 有仓位就确认离场单都挂着（限价开仓在两根之间成交后补挂；被拒的下一分钟再挂）。收盘那一步还没走完时不插手。补挂结果不明
 * 就停下，返回那一笔（部署随即按结果不明暂停，SIGLA-2049）。仓位变了先重算保底止损（SIGLA-2270），并进仓位级止损一起补挂，
 * 返回此刻的保底止损（空仓为 null）。
 */
async function ensureExits(
  deps: DeploymentDeps,
  live: LiveDeploymentDeps,
  deployment: Deployment,
  state: LiveState,
  ledger: LiveLedger,
  repairingBreakout: boolean,
  tierWriteUnconfirmed: boolean,
): Promise<{
  readonly events: DeploymentEvent[];
  readonly unknown?: LiveUnknownWrite;
  readonly floorStop: LiveFloorStop | null;
}> {
  if (
    ledger.snapshot().position === null &&
    !ledger.snapshot().orders.some((order) => order.takeProfitTier !== undefined)
  )
    return { events: [], floorStop: null };
  if (ledger.hasAwaitingBreakoutFill()) return { events: [], floorStop: state.floorStop ?? null };
  // 收盘那一步没走完时交给它自己挂；开仓在排队（SIGLA-2342）的例外：排队只停在开仓阶段、离场单还没规划，到点续发时按账本重算，
  // 现在补挂不会重复，排队的这一分钟里成交的仓位也不会没有止损
  const market =
    repairingBreakout || state.pending === null || state.pending.deferredSince !== undefined
      ? await deps.archive.market(deployment.config.coin)
      : null;
  if (market === null) return { events: [], floorStop: state.floorStop ?? null };
  const now = deps.now();
  const floorStop = nextFloorStop(state.floorStop, ledger, deployment);
  // 追踪止损的激活价按最近一根收盘已越过：补挂时不再带它（SIG-205）
  const activated = reachedTrailingActivation(
    ledger.snapshot(),
    market.value,
    deployment.lastClose,
  );
  if (activated !== null) ledger.markTrailingActivated(activated);
  const exits = ensureLiveExitOrders(
    ledger.snapshot(),
    market.value,
    floorStop?.price ?? null,
    now,
  );
  ledger.setTakeProfitPlan(exits.takeProfitPlan);
  // 幂等键取这一分钟：同一分钟内重放（DO 重启）键不变，下一分钟重试换新键
  const actions = tierWriteUnconfirmed
    ? exits.actions.filter(
        (write) => write.takeProfitTier === undefined && !write.cancelTakeProfitTier,
      )
    : exits.actions;
  const writes = keyLiveActions(actions, {
    deploymentId: deployment.id,
    barOpenTime: now - (now % MINUTE_MS),
    seq: 0,
    source: "sync",
    coin: deployment.config.coin,
    leverage: deployment.config.leverage,
    equity: ledger.equity(deployment.lastClose).toFixed(),
  });
  const events: DeploymentEvent[] = [];
  for (const write of writes) {
    // 新的那张 / 那对没挂上：旧的不撤，下一分钟再试（SIG-199）
    if (waitsForReplacement(write, ledger.snapshot())) continue;
    // 单子补挂、撤掉后列表会缩短。同一分钟重入，按单子内容派生序号，不能把别档的回执认作自己的。
    const keyed =
      write.takeProfitTier === undefined && !write.cancelTakeProfitTier
        ? write
        : {
            ...write,
            request: {
              ...write.request,
              key: {
                ...write.request.key,
                seq:
                  Number.parseInt(
                    (
                      await liveCloidOf(
                        deployment.id,
                        JSON.stringify([write.takeProfitTier, write.request.action]),
                      )
                    ).slice(-12),
                    16,
                  ) +
                  2 ** 48,
              },
              // 只减仓与撤单不看名义上限，固定值让同一分钟重发的请求不随权益变动。
              override: { ...write.request.override, maxOrderNotionalUsd: "0" },
            },
          };
    const outcome = await submitLiveWrite(live, keyed.request);
    events.push(...applyLiveReceipt(ledger, keyed, outcome, now));
    const unknown = unknownWriteOf(keyed, outcome, now);
    if (unknown !== null) return { events, unknown, floorStop };
  }
  return { events, floorStop };
}

async function syncLiveDeployment(
  deps: DeploymentDeps,
  deployment: Deployment,
  bot: LiveBotStatus,
): Promise<void> {
  const { delegation, killSwitch } = bot;
  const live = deps.live;
  const snapshot = deps.deployments.snapshot(deployment.id);
  if (live === undefined || snapshot?.live === undefined) return;
  const state = snapshot.live;
  const master = await masterOf(live, state);
  if (master === null) return;
  const { coin } = deployment.config;
  const now = deps.now();
  const ledger = new LiveLedger(state.ledger);
  const events: DeploymentEvent[] = [];
  let changed = master !== state.master;
  const position = await live.accounts.openPosition(master, coin);
  const actual = new BigNumber(position.size);
  // 仓位级止盈止损还没认领到 oid：查挂单认领（之后交易所触发的成交才能按 oid 归属）
  if (ledger.snapshot().unclaimedTpsl !== undefined && ledger.snapshot().position !== null) {
    ledger.claimTpsl(await live.accounts.triggerOrders(master, coin));
    changed = true;
  }
  // 结果不明的写先按 cloid 查清（SIGLA-2049）
  const hadUnknown = (state.unknownWrites ?? []).length > 0;
  const clarified = await clarifyUnknownWrites(live, master, state, ledger, now);
  events.push(...clarified.events);
  changed ||= clarified.events.length > 0;
  let manualFills = clarified.manualFills;
  let unknownWrites = clarified.unknownWrites;
  const drift = state.drift;
  // 报过的偏差没再变：不每分钟重拉（权重 20），隔一段时间再核对，等晚到的成交把它对平
  const driftSettled =
    drift !== undefined &&
    drift.reported &&
    drift.actual === actual.toFixed() &&
    now - drift.checkedAt < DRIFT_RECHECK_MS;
  const entryStatuses = await readEntryStatuses(
    live,
    master,
    ledger,
    deployment.status === "paused",
  );
  for (const { order, status } of entryStatuses)
    if (status?.status === "filled") ledger.expectBreakoutFill(order);
  const tierStatuses = await readTakeProfitStatuses(live, master, ledger);
  const pulled =
    tierStatuses.some(
      ({ order, status }) =>
        status?.status === "filled" ||
        (status?.remainingSize !== undefined &&
          new BigNumber(status.remainingSize).lt(
            new BigNumber(order.size ?? "0").minus(order.filledSize ?? "0"),
          )),
    ) ||
    (!actual.eq(ledger.signedSize()) && !driftSettled) ||
    ledger.hasAwaitingBreakoutFill() ||
    entryStatuses.some(hasNewBreakoutFill) ||
    fundingDue(ledger, state, deployment, now);
  let liquidated = false;
  let floorHit = false;
  if (pulled) {
    const history = await pullAccountHistory(live, master, deployment, manualFills, ledger);
    events.push(...history.events);
    manualFills = history.manualFills;
    liquidated = history.liquidated;
    floorHit = history.floorHit;
    changed = true;
  }
  // 撤过的单这一分钟核对过了（仓位对不上已拉了成交明细；成交晚到的记成偏差，照样每分钟对账），可以回到空闲（SIGLA-2269）。
  // 放在补挂离场单之前：补挂里替换掉的单子要等下一分钟再核对
  changed = ledger.markCancelsChecked() || changed;
  const gone = entryStatuses.flatMap(({ order, status }) =>
    status === null
      ? !isBreakout(order)
        ? [order.oid]
        : []
      : !isLiveOrderActive(status)
        ? [order.oid]
        : [],
  );
  const finishedTiers: number[] = [];
  for (const { order, status } of tierStatuses) {
    if (status === null || isLiveOrderActive(status)) continue;
    const current = ledger.findOrder(order.oid);
    const expected =
      status.status === "filled"
        ? new BigNumber(order.size ?? "0")
        : new BigNumber(order.size ?? "0").minus(status.remainingSize ?? order.size ?? "0");
    const filled = new BigNumber(current?.filledSize ?? "0");
    if (!filled.gte(expected)) continue;
    if (
      status.status === "minTradeNtlRejected" &&
      order.takeProfitTier !== undefined &&
      ledger.snapshot().position !== null
    ) {
      const size = new BigNumber(order.size ?? "0").minus(filled).toFixed();
      ledger.delayTakeProfit(takeProfitRetryKey(order.intentId, order.takeProfitTier, size), now);
    }
    finishedTiers.push(order.oid);
  }
  const beforeFinishedTiers = ledger.snapshot();
  ledger.cancelOrders(finishedTiers, true);
  changed ||= ledger.snapshot() !== beforeFinishedTiers;
  if (gone.some((oid) => ledger.snapshot().orders.some((order) => order.oid === oid))) {
    ledger.cancelOrders(gone);
    changed = true;
  }
  // 委托已失效写不了单，不补挂离场单（交易所上已有的离场单不依赖 key，照常保护仓位，SIGLA-2050）
  const writable = delegation !== "revoked";
  let observedPosition = position;
  const repairingBreakout = ledger.breakoutRepair() !== null;
  if (writable && !liquidated && !floorHit) {
    const breakout = await syncBreakoutEntries({
      deps,
      live,
      deployment,
      ledger,
      entries: entryStatuses,
      actual,
      canOpen: delegation === "valid" && !killSwitch,
      hasUnknownWrite: hadUnknown || unknownWrites.length > 0,
      perMinuteActionLimit: bot.perMinuteActionLimit,
      now,
      // 先落已挂的新单／已成交的减仓回执，再尝试撤旧和补保护，以便分钟重试能认领这些单。
      checkpoint(writes) {
        saveAndNotify(deps, {
          deployment,
          change: {
            snapshot: withLedger(
              snapshot,
              withUnsettled(state, { manualFills, unknownWrites }),
              ledger,
              { master },
            ),
            events: [...events.splice(0), ...writes],
            equity: null,
          },
        });
      },
    });
    events.push(...breakout.events);
    if (breakout.unknown !== null) unknownWrites = [...unknownWrites, breakout.unknown];
    if (breakout.corrected) observedPosition = { ...position, size: ledger.signedSize().toFixed() };
    changed ||= breakout.events.length > 0;
  }
  let floorStop = state.floorStop ?? null;
  if (!liquidated && !floorHit && writable) {
    const before = ledger.snapshot();
    const tierWriteUnconfirmed = unknownWrites.some(
      ({ write }) => write.takeProfitTier !== undefined || write.cancelTakeProfitTier,
    );
    const exits = await ensureExits(
      deps,
      live,
      deployment,
      state,
      ledger,
      repairingBreakout,
      tierWriteUnconfirmed,
    );
    events.push(...exits.events);
    changed ||=
      exits.events.length > 0 || exits.floorStop !== floorStop || before !== ledger.snapshot();
    floorStop = exits.floorStop;
    if (exits.unknown !== undefined) unknownWrites = [...unknownWrites, exits.unknown];
  }
  const next = liquidated
    ? { drift, reported: null }
    : nextDrift(drift, observedPosition, ledger.signedSize(), now, { pulled });
  if (next.reported !== null) events.push(next.reported);
  // 对上了，攒着的手动成交也一起清掉（手动开了又平，和本部署无关）
  if (next.drift === undefined && !liquidated) {
    changed ||= manualFills.length > 0;
    manualFills = [];
  }
  changed ||= unknownWrites.length !== clarified.unknownWrites.length;
  const { drift: _drift, ...rest } = withUnsettled(state, { manualFills, unknownWrites });
  const nextState: LiveState = {
    ...rest,
    master,
    floorStop,
    ...(pulled ? { fundingCheckedHour: settledHour(now) } : {}),
    ...(next.drift === undefined ? {} : { drift: next.drift }),
  };
  // 运行中的部署出状况就暂停（委托失效 / 快到期、结果不明——这一分钟才查清的也算、报过的偏差，`faultPauseReason`）；上一次
  // 暂停没成（Bot 抛异常）的，下一分钟接着暂停。已经暂停的（用户暂停等）不改暂停原因、不另推送，恢复时同样要查清 / 二选一
  const pauseReason =
    deployment.status === "running"
      ? faultPauseReason(deployment.consecutiveErrors, nextState, {
          delegation,
          unknownSeen: hadUnknown,
          killSwitch,
        })
      : null;
  // 暂停中的部署不该有没成交的开仓单（查清后还挂着的、暂停时没撤掉的）：先去掉交易所上已经没有的，剩下的撤掉（SIGLA-2049）；
  // 委托失效时撤不了
  const strayEntries =
    deployment.status === "paused" && writable && ledger.restingOids(["entry"]).length > 0;
  if (!changed && next.drift === drift && pauseReason === null && !strayEntries) return;
  const saved = withLedger(snapshot, nextState, ledger, {});
  saveAndNotify(deps, { deployment, change: { snapshot: saved, events, equity: null } });
  // 被强平（spec §11.5），或保底止损成交了（= 回撤上限触发，SIGLA-2270）：直接停止
  const risk = riskStopOf({ liquidated, floorHit });
  if (risk !== null) await stopLiveOnRisk(deps, deployment, saved, risk, delegation);
  else if (pauseReason !== null) await pauseLiveDeployment(deps, deployment, saved, pauseReason);
  else if (strayEntries) {
    const cancelled = await cancelLiveEntries(deps, deployment, saved);
    saveAndNotify(deps, {
      deployment,
      change: { snapshot: cancelled.snapshot, events: cancelled.events, equity: null },
    });
  }
}

/**
 * 这个活跃部署（运行中 + 暂停中）要不要做分钟对账：开了实盘开关的实盘部署，空闲的不做，只在收盘求值之前对一次账
 *（`isLiveIdle`，SIGLA-2269）。
 */
export function needsMinuteSync(
  deps: Pick<DeploymentDeps, "deployments" | "live">,
  deployment: Deployment,
): boolean {
  if (deps.live?.enabled !== true || deployment.mode !== "live") return false;
  const state = deps.deployments.snapshot(deployment.id)?.live;
  return state !== undefined && !isLiveIdle(state);
}

/**
 * alarm：对名下不空闲的实盘部署做一次分钟对账，再给刚停止、还有回执没对上实收的补一次对账（SIGLA-2322）。某个部署失败不挡
 * 别的。
 */
export async function syncLiveDeployments(deps: DeploymentDeps): Promise<AdvanceFailure[]> {
  const failures = await syncActiveLive(deps);
  for (const deployment of liveDeploymentsToReconcileAfterStop(deps)) {
    try {
      await reconcileLiveAfterStop(deps, deployment);
    } catch (error) {
      failures.push({ deploymentId: deployment.id, error });
    }
  }
  return failures;
}

async function syncActiveLive(deps: DeploymentDeps): Promise<AdvanceFailure[]> {
  const deployments = deps.deployments.listActive().filter((item) => needsMinuteSync(deps, item));
  if (deployments.length === 0) return [];
  // 委托状态与 kill switch 每分钟问一次 Bot（每个所有者一次，SIGLA-2050 / 2051；全部空闲时只在收盘问）。问不到这一分钟就不判
  //（Bot 不可用时写本来就发不出去），错误记进各部署的失败里
  const failures: AdvanceFailure[] = [];
  let bot: LiveBotStatus = { delegation: "valid", killSwitch: false, perMinuteActionLimit: 0 };
  try {
    bot = await readBotStatus(deps);
  } catch (error) {
    failures.push(...deployments.map((deployment) => ({ deploymentId: deployment.id, error })));
  }
  for (const deployment of deployments) {
    try {
      await syncLiveDeployment(deps, deployment, bot);
    } catch (error) {
      failures.push({ deploymentId: deployment.id, error });
    }
  }
  return failures;
}

/**
 * 运行中查看突破挂单，暂停中查看全部开仓挂单。HL 的 triggered 仍可能在簿上，未知 oid 不当突破单的撤单确认。
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint#query-order-status-by-oid-or-cloid
 */
async function readEntryStatuses(
  live: LiveDeploymentDeps,
  master: string,
  ledger: LiveLedger,
  paused: boolean,
): Promise<readonly { order: LiveOrder; status: LiveOrderStatus | null }[]> {
  return Promise.all(
    ledger
      .snapshot()
      .orders.flatMap((order) =>
        order.role !== "entry" || order.cloid === null || (!paused && !isBreakout(order))
          ? []
          : [live.accounts.orderStatus(master, order.cloid).then((status) => ({ order, status }))],
      ),
  );
}

async function readTakeProfitStatuses(
  live: LiveDeploymentDeps,
  master: string,
  ledger: LiveLedger,
) {
  return Promise.all(
    ledger
      .snapshot()
      .orders.flatMap((order) =>
        order.takeProfitTier === undefined || order.cloid === null
          ? []
          : [live.accounts.orderStatus(master, order.cloid).then((status) => ({ order, status }))],
      ),
  );
}

function isBreakout(order: LiveOrder): boolean {
  return order.breakout !== undefined || order.trigger !== undefined;
}
