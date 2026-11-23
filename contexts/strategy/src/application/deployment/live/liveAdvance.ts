import { bucketStart } from "../../../domain/archive/aggregation";
import { drawdownBreached, nextPeakEquity } from "../../../domain/deployment/lifecycle";
import { ARCHIVE_RETRY_MS, barMode, nextRunAfter } from "../../../domain/deployment/schedule";
import type { EngineSnapshot } from "../../../domain/engine/session";
import type { Deployment, DeploymentEvent } from "../../../domain/entities/deployment";
import {
  ensureLiveExitOrders,
  reachedTrailingActivation,
  takeProfitMinimumRejected,
  trailingActivationPassed,
  waitsForReplacement,
} from "../../../domain/live/exits";
import {
  faultPauseReason,
  isBreakoutUnavailable,
  MAX_CONSECUTIVE_REJECTIONS,
  nextRejectionCount,
  unknownWriteOf,
} from "../../../domain/live/faults";
import { nextFloorStop } from "../../../domain/live/floor";
import { emptyLiveLedger, LiveLedger } from "../../../domain/live/ledger";
import {
  countsTowardBotMinuteLimit,
  isMinuteLimitDenial,
  liveOpenBlockedUntil,
  withBotMinuteLimitReached,
  withLiveOpenSpend,
} from "../../../domain/live/openBudget";
import {
  keyLiveActions,
  planLiveWrites,
  type LivePlanContext,
  type LivePlannedWrite,
} from "../../../domain/live/planner";
import { applyLiveReceipt } from "../../../domain/live/receipts";
import { riskStopOf } from "../../../domain/live/reconcile";
import type { LiveBar, LiveUnknownWrite } from "../../../domain/live/state";
import {
  adjustsReversedTieredExit,
  evaluatedExitDeclarations,
  sameEntryReversal,
  type EntryIntent,
  type ExitIntent,
} from "../../../domain/signal/dsl";
import { MAX_BARS_BACK, toSignalBar } from "../../../domain/signal/runtime";
import type { MarketSpec } from "../../../domain/value-objects/marketData";
import { TIMEFRAME_MS } from "../../../domain/value-objects/timeframe";
import { ENGINE_VERSION } from "../../../domain/value-objects/versions";
import { enterSandboxBundle, versionDslVersion } from "../../sandboxBundle";
import { retryMissingCandle } from "../archiveFreshness";
import { deploymentArchive, deploymentBars } from "../bars";
import { saveAndNotify, type DeploymentDeps } from "../deps";
import {
  coveredCandleReads,
  readyObservationBars,
  versionCandleReads,
  type ObservationBar,
} from "../observations";
import {
  pauseLiveDeployment,
  readBotStatus,
  stopLiveOnRisk,
  type LiveBotStatus,
} from "./liveLifecycle";
import { reconcileLiveAtClose, withUnknownWrites, withUnsettled } from "./liveReconcile";
import { submitLiveWrite } from "./liveTrading";

/** 记下刚发出去的一笔开仓类写（SIGLA-2342）。 */
function recordOpenSpend(deps: DeploymentDeps): void {
  deps.deployments.saveLiveOpenSpends(
    withLiveOpenSpend(deps.deployments.liveOpenSpends(), { at: deps.now(), actions: 1 }),
  );
}

/**
 * Bot 只因每分钟额度拒了（它自己的写占了额度）：本地记成从现在起占满一个窗口，这一笔和之后到的开仓都等到腾出来（先到先发不被
 * 插队）。返回腾出来的时刻。
 */
function recordBotMinuteLimit(deps: DeploymentDeps, limit: number): number {
  const now = deps.now();
  const spends = withBotMinuteLimitReached(deps.deployments.liveOpenSpends(), now, limit);
  deps.deployments.saveLiveOpenSpends(spends);
  return liveOpenBlockedUntil(spends, now, limit) ?? now;
}

/** 这根发到哪了；`deferredUntil` = 开仓因 Bot 每分钟额度顺延，到这个时刻接着发（这根没走完）。 */
interface SubmittedBar {
  readonly snapshot: EngineSnapshot;
  readonly deferredUntil: number | null;
}

/**
 * 日志里的请求先落盘再提交；回执、账本与进度在同一个仓储事务中提交。开仓类写按所有者排队（SIGLA-2342）：过去 60 秒的开仓类写
 * 用满了 Bot 的每分钟额度、或 Bot 只因这个额度拒了，就停在这一笔、日志原样留着，到点接着发（幂等键不变；Bot 闸拒不建审批，同一个键
 * 重发会重新过闸）。不算被拒，每根只记一次顺延事件。只减仓的写不占额度，不排队。
 */
async function submitBar(
  deps: DeploymentDeps,
  deployment: Deployment,
  initial: EngineSnapshot,
  market: MarketSpec,
  perMinuteActionLimit: number,
): Promise<SubmittedBar> {
  let snapshot = initial;
  const live = deps.live!;
  const ledger: LiveLedger = new LiveLedger(snapshot.live!.ledger);
  let pending = snapshot.live!.pending!;
  let rejections = snapshot.live!.rejections ?? 0;
  let unknownWrites: readonly LiveUnknownWrite[] = snapshot.live!.unknownWrites ?? [];
  let floorStop = snapshot.live!.floorStop ?? null;
  const positionAtSignal =
    pending.positionAtSignal === undefined ? ledger.snapshot().position : pending.positionAtSignal;
  const reversal = sameEntryReversal(pending.intents, positionAtSignal);
  function declareExit(exit: ExitIntent) {
    const current = ledger.snapshot().position;
    if (exit.adjusted === true) {
      if (
        positionAtSignal === null ||
        current?.entryTime !== positionAtSignal.entryTime ||
        current.entryId !== positionAtSignal.entryId ||
        current.direction !== positionAtSignal.direction
      )
        return;
      ledger.declare(exit);
    } else {
      ledger.declare(exit, exit.fromEntry === reversal?.id ? reversal.direction : undefined);
    }
  }
  // 风险单先登记同根最终声明。旧脚本的逐条处理顺序保持原样。
  const riskExits = pending.intents.some(
    (intent) => intent.kind === "entry" && intent.qtyType === "risk",
  )
    ? evaluatedExitDeclarations(pending.intents, reversal?.id)
    : null;
  if (pending.intentIndex === 0) {
    for (const exit of riskExits?.values() ?? []) declareExit(exit);
  }
  function restoreRiskExits(entry: EntryIntent) {
    if (entry.riskBasis === undefined) return;
    for (const exit of riskExits?.values() ?? []) {
      if (exit.fromEntry === entry.id) declareExit(exit);
    }
  }
  const time = pending.candle.time + TIMEFRAME_MS[deployment.config.interval];
  const context = (): LivePlanContext => ({
    deploymentId: deployment.id,
    barOpenTime: pending.candle.time,
    coin: deployment.config.coin,
    leverage: deployment.config.leverage,
    equity: ledger.equity(pending.candle.close).toFixed(),
    seq: pending.nextSeq,
  });
  function save(events: readonly DeploymentEvent[] = []) {
    snapshot = {
      ...snapshot,
      ledger: ledger.accountSnapshot(),
      live: {
        ...withUnsettled(snapshot.live!, {
          manualFills: snapshot.live!.manualFills ?? [],
          unknownWrites,
        }),
        ledger: ledger.snapshot(),
        pending,
        rejections,
        floorStop,
      },
    };
    saveAndNotify(deps, { deployment, change: { snapshot, events, equity: null } });
  }
  function defer(write: LivePlannedWrite, until: number): SubmittedBar {
    const first = pending.deferredSince === undefined;
    pending = { ...pending, deferredSince: pending.deferredSince ?? deps.now() };
    save(first ? [{ kind: "live_deferred", time, intentId: write.intentId, until }] : []);
    return { snapshot, deferredUntil: until };
  }
  // 结果不明、或连续被拒到了上限：这根不再往下发（SIGLA-2049），走完后按出状况暂停
  while (
    !pending.uncertain &&
    pending.phase !== "done" &&
    rejections < MAX_CONSECUTIVE_REJECTIONS
  ) {
    const write = pending.writes[pending.writeIndex];
    if (write !== undefined) {
      // 替换离场单时新的没挂上（被拒 / 被闸拒）：旧的不撤，留在交易所与账本上，下一分钟对账再试（SIG-199）
      if (waitsForReplacement(write, ledger.snapshot())) {
        pending = { ...pending, writeIndex: pending.writeIndex + 1 };
        save();
        continue;
      }
      const action = write.request.action;
      // 前一笔只减仓没有全成，或者本根已被拒绝：不允许新开仓越过它。加仓（SIG-205）反过来要仓位还在。这笔写属于刚规划的那条
      // 意图（逐条规划、规划完才发）。
      const held = ledger.snapshot().position !== null;
      const adding = pending.intents[pending.intentIndex - 1]?.kind === "add";
      if (
        action.kind === "order" &&
        !action.reduceOnly &&
        (pending.denied ||
          ledger.hasAwaitingBreakoutFill() ||
          ledger.breakoutRepair() !== null ||
          (adding
            ? !held
            : action.reversalSize === undefined
              ? held
              : !ledger.closeableSize(action.side).eq(action.reversalSize)))
      ) {
        pending = { ...pending, writeIndex: pending.writeIndex + 1 };
        save([{ kind: "live_skipped", time, intentId: write.intentId, reason: "entry_aborted" }]);
        continue;
      }
      const budgeted = countsTowardBotMinuteLimit(action);
      if (budgeted) {
        const blockedUntil = liveOpenBlockedUntil(
          deps.deployments.liveOpenSpends(),
          deps.now(),
          perMinuteActionLimit,
        );
        if (blockedUntil !== null) return defer(write, blockedUntil);
      }
      const outcome = await submitLiveWrite(live, write.request);
      if (isMinuteLimitDenial(outcome))
        return defer(write, recordBotMinuteLimit(deps, perMinuteActionLimit));
      // 闸拒的没提交，Bot 不计；HL 拒、结果不明的照计
      if (budgeted && outcome.status !== "denied") recordOpenSpend(deps);
      const events = applyLiveReceipt(ledger, write, outcome, time, deps.now());
      const minimumRejected = takeProfitMinimumRejected(write, outcome);
      // 追踪止损激活价已越过被拒（SIG-205）：账本已记下、下一分钟不带激活价重挂，不算连拒
      if (!minimumRejected && !trailingActivationPassed(action, outcome))
        rejections = nextRejectionCount(rejections, outcome);
      // 结果不明：记下这一笔，这根不再往下发，部署随即暂停、每分钟按 cloid 查清（SIGLA-2049）
      // 结果不明：记下这一笔，部署随即暂停、每分钟按 cloid 查清（SIGLA-2049）
      const unknown = unknownWriteOf(write, outcome, time);
      if (unknown !== null) unknownWrites = [...unknownWrites, unknown];
      pending = {
        ...pending,
        writeIndex: pending.writeIndex + 1,
        denied:
          pending.denied ||
          ((outcome.status === "denied" || outcome.status === "rejected") &&
            !minimumRejected &&
            !isBreakoutUnavailable(outcome)),
        uncertain: outcome.status === "unknown",
      };
      const intent = pending.intents[pending.intentIndex - 1];
      const next = pending.writes[pending.writeIndex];
      if (
        action.kind === "order" &&
        action.reduceOnly &&
        (outcome.status === "filled" || outcome.status === "partially_filled") &&
        ledger.snapshot().position === null &&
        intent?.kind === "entry" &&
        next?.request.action.kind === "order" &&
        !next.request.action.reduceOnly
      ) {
        // 反手的购买力以实际平仓价 / 手续费重算；新请求尚未提交，沿用已分配的序号。
        restoreRiskExits(intent);
        const replanned = planLiveWrites({
          ...context(),
          seq: next.request.key.seq,
          intents: [intent],
          ledger: ledger.snapshot(),
          market,
          close: pending.candle.close,
        });
        pending = {
          ...pending,
          writes: [...pending.writes.slice(0, pending.writeIndex), ...replanned.writes],
          nextSeq: next.request.key.seq + replanned.writes.length,
        };
        events.push(
          ...replanned.skipped.map((skip) => ({ kind: "live_skipped" as const, time, ...skip })),
        );
      }
      save(events);
      continue;
    }
    if (pending.phase === "exits") {
      pending = { ...pending, phase: "done" };
      save();
      continue;
    }
    const intent = pending.intents[pending.intentIndex];
    if (intent === undefined) {
      // 突破反手回执先等 HL 成交明细，补挂离场单时再用真实仓位。
      if (ledger.hasAwaitingBreakoutFill()) {
        pending = { ...pending, phase: "done" };
        save();
        continue;
      }
      // 开仓、加减仓后重算保底止损（SIGLA-2270），并进仓位级止损一起挂
      floorStop = nextFloorStop(floorStop, ledger, deployment);
      // 追踪止损的激活价按收盘价已越过：重挂时不再带它（SIG-205）
      const activated = reachedTrailingActivation(ledger.snapshot(), market, pending.candle.close);
      if (activated !== null) ledger.markTrailingActivated(activated);
      const exits = ensureLiveExitOrders(
        ledger.snapshot(),
        market,
        floorStop?.price ?? null,
        deps.now(),
      );
      ledger.setTakeProfitPlan(exits.takeProfitPlan);
      const writes = keyLiveActions(exits.actions, context());
      pending = {
        ...pending,
        phase: "exits",
        writes,
        writeIndex: 0,
        nextSeq: pending.nextSeq + writes.length,
      };
      save(exits.skipped.map((skip) => ({ kind: "live_skipped", time, ...skip })));
      continue;
    }
    if ((intent.kind === "entry" || intent.kind === "add") && pending.denied) {
      pending = { ...pending, intentIndex: pending.intentIndex + 1 };
      save([{ kind: "live_skipped", time, intentId: intent.id, reason: "entry_aborted" }]);
      continue;
    }
    if (
      intent.kind === "exit" &&
      (riskExits === null || adjustsReversedTieredExit(intent, reversal?.id))
    )
      declareExit(intent);
    if (intent.kind === "cancel" && !riskExits?.has(intent.id)) ledger.cancelDeclaration(intent.id);
    if (intent.kind === "entry") restoreRiskExits(intent);
    const plan = planLiveWrites({
      ...context(),
      intents: [intent],
      ledger: ledger.snapshot(),
      market,
      close: pending.candle.close,
    });
    pending = {
      ...pending,
      intentIndex: pending.intentIndex + 1,
      writes: plan.writes,
      writeIndex: 0,
      nextSeq: pending.nextSeq + plan.writes.length,
    };
    save(plan.skipped.map((skip) => ({ kind: "live_skipped", time, ...skip })));
  }
  return { snapshot, deferredUntil: null };
}

function settled(
  deployment: Deployment,
  snapshot: EngineSnapshot,
  candle: LiveBar["candle"],
): { deployment: Deployment; snapshot: EngineSnapshot; equity: string } {
  const ledger: LiveLedger = new LiveLedger(snapshot.live!.ledger);
  const equity = ledger.equity(candle.close).toFixed();
  // 这根走完了；结果不明的写已记在 `LiveState.unknownWrites`，由暂停与分钟对账接手（SIGLA-2049）
  return {
    deployment: {
      ...deployment,
      cursor: candle.time,
      lastClose: candle.close,
      nextRunAt: nextRunAfter(candle.time, deployment.config.interval),
      engineVersion: ENGINE_VERSION,
      peakEquity: nextPeakEquity(deployment.peakEquity, equity),
    },
    snapshot: {
      ...snapshot,
      ledger: ledger.accountSnapshot(),
      live: {
        ...snapshot.live!,
        ledger: ledger.snapshot(),
        pending: null,
      },
    },
    equity,
  };
}

/**
 * 实盘收盘推进：历史根只推进脚本状态，只有当前最新的已收盘根能发单；不读 / 等归档资金费。暂停中只对账、判回撤上限，
 * 不跑脚本、不发单（SIGLA-2047）。
 */
export async function advanceLiveDeployment(
  deps: DeploymentDeps,
  start: Deployment,
): Promise<void> {
  if (deps.live?.enabled !== true || start.status === "stopped") return;
  const paused = start.status === "paused";
  const { config } = start;
  const step = TIMEFRAME_MS[config.interval];
  const now = deps.now();
  const retry = () => deps.deployments.reschedule(start.id, now + ARCHIVE_RETRY_MS);
  let snapshot = deps.deployments.snapshot(start.id);
  const market = await deps.archive.market(config.coin);
  if (snapshot === null || market === null) return retry();
  snapshot = {
    ...snapshot,
    live: snapshot.live ?? { ledger: emptyLiveLedger(config.initialCapital), pending: null },
  };
  let deployment = start;
  function finish(candle: LiveBar["candle"]) {
    const result = settled(deployment, snapshot!, candle);
    deployment = result.deployment;
    snapshot = result.snapshot;
    saveAndNotify(deps, {
      deployment,
      change: {
        snapshot,
        events: [],
        equity: {
          time: candle.time + step,
          equity: result.equity,
          buyAndHold: config.initialCapital,
        },
      },
    });
  }
  /**
   * 发这根的写；开仓在排队（SIGLA-2342）就改约到额度腾出来的时刻、这根先不收尾，返回 true（调用方随即返回，到点接着发）。
   */
  async function submitOrDefer(perMinuteActionLimit: number): Promise<boolean> {
    const submitted = await submitBar(
      deps,
      deployment,
      snapshot!,
      market!.value,
      perMinuteActionLimit,
    );
    snapshot = submitted.snapshot;
    if (submitted.deferredUntil === null) return false;
    deps.deployments.reschedule(deployment.id, submitted.deferredUntil);
    return true;
  }
  /** 这根走完之后：下单结果不明、连续被拒、连续出错到了上限就暂停（SIGLA-2049）。暂停了返回 true。 */
  async function pauseIfFaulted(): Promise<boolean> {
    const reason = faultPauseReason(deployment.consecutiveErrors, snapshot!.live!);
    if (reason === null) return false;
    await pauseLiveDeployment(deps, deployment, snapshot!, reason);
    return true;
  }
  /**
   * 求值之前：委托失效 / 快到期、kill switch 拉下（SIGLA-2051）、已有结果不明还没查清的写（SIGLA-2049）、报过的仓位偏差（SIGLA-2048 / 2269），不求值、不发新单，
   * 先暂停。暂停了返回 true。
   */
  async function pauseIfBlocked({ delegation, killSwitch }: LiveBotStatus): Promise<boolean> {
    if (paused) return false;
    const reason = faultPauseReason(
      0,
      { ...snapshot!.live!, rejections: 0 },
      { delegation, killSwitch },
    );
    if (reason === null) return false;
    await pauseLiveDeployment(deps, deployment, snapshot!, reason);
    return true;
  }
  // 暂停前没走完的那根不续（暂停时已丢掉没发的部分，SIGLA-2049）
  const interrupted = paused ? null : snapshot.live!.pending;
  const reads = paused ? [] : versionCandleReads(deps.repository, deployment.versionId);
  // 续发已经准备好的写仍要先检查 Bot。等归档的根通过预读后才读 Bot 和对账。
  let bot = reads.length === 0 || interrupted !== null ? await readBotStatus(deps) : undefined;
  if (bot !== undefined && (await pauseIfBlocked(bot))) return;
  if (interrupted !== null) {
    const stale =
      interrupted.phase !== "done" &&
      interrupted.candle.time < bucketStart(now, config.interval) - step;
    if (stale) {
      // 跨根了：没发的不再发（不补跑），这根照常收尾。正在发的那笔分不清到没到 Bot，按结果不明暂停（没有 cloid 可查，交给
      // 分钟对账的仓位核对；交易所上的离场单照常保护仓位）。开仓还在排队（SIGLA-2342）的那笔确定没发出去：记放弃，不算结果
      // 不明（续发途中 DO 宕过一整根才会分不清，那时漏记的成交由分钟对账按仓位偏差兜住）
      const waiting =
        interrupted.deferredSince === undefined
          ? undefined
          : interrupted.writes[interrupted.writeIndex];
      const inFlight =
        waiting === undefined ? interrupted.writes[interrupted.writeIndex] : undefined;
      const unknown = inFlight === undefined ? [] : [{ write: inFlight, cloid: null, time: now }];
      snapshot = {
        ...snapshot,
        live: { ...withUnknownWrites(snapshot.live!, unknown), pending: null },
      };
      const events: DeploymentEvent[] = [
        { kind: "stale_pending_bar", time: now, barOpenTime: interrupted.candle.time },
      ];
      if (waiting !== undefined)
        events.push({
          kind: "live_skipped",
          time: interrupted.candle.time + step,
          intentId: waiting.intentId,
          reason: "entry_aborted",
        });
      saveAndNotify(deps, { deployment, change: { snapshot, events, equity: null } });
    } else if (await submitOrDefer(bot!.perMinuteActionLimit)) return;
    finish(interrupted.candle);
    if (await pauseIfFaulted()) return;
  }
  const bars = await deploymentBars(deps, config.coin, config.interval, deployment.cursor + step);
  const { range } = bars;
  const from = deployment.cursor + step;
  const through = Math.min(range?.to ?? from, bucketStart(now, config.interval));
  if (range === null || through < from + step) {
    // 刚续完被打断 / 顺延的那根、下一根还没收盘：`finish` 已排到下一根收盘，不用 30 秒一重试
    if (interrupted !== null && bucketStart(now, config.interval) < from + step) return;
    return retryMissingCandle(deps, deployment, now);
  }
  const candles = await bars.candles(from, through);
  if (candles.length === 0) return retryMissingCandle(deps, deployment, now);
  const covered = await coveredCandleReads(deps.coverage, config.coin, reads);
  const ready: {
    readonly bars: readonly ObservationBar[];
    readonly retryAt: number | null;
    readonly waitingForCandle?: boolean;
  } = paused
    ? { bars: candles.map((candle) => ({ candle })), retryAt: null }
    : await readyObservationBars(deploymentArchive(deps), config, covered, candles, from, now);
  const latest = ready.bars.at(-1)?.candle;
  if (latest === undefined) {
    if (ready.waitingForCandle === true) return retryMissingCandle(deps, deployment, now);
    return ready.retryAt === null ? retry() : deps.deployments.reschedule(start.id, ready.retryAt);
  }
  if (bot === undefined) {
    bot = await readBotStatus(deps);
    if (await pauseIfBlocked(bot)) return;
  }
  const { delegation, perMinuteActionLimit } = bot;
  // 有要推进的 K 线才对账（归档没跟上时 30 秒一重试，不白花权重）：回执没带的手续费、整点资金费补进账本，脚本看到的是
  // 真实权益（SIGLA-2045）。对账时发现被强平：直接停止，这根不再求值（SIGLA-2048）。空闲部署没有分钟对账，在这里判仓位
  // 偏差：运行中的随即暂停、这根不求值；已暂停的只记下偏差（SIGLA-2269）
  const reconciled = await reconcileLiveAtClose(deps, deployment, snapshot, {
    checkIdleDrift: true,
  });
  // 被强平，或交易所上的保底止损成交了（= 回撤上限触发，SIGLA-2270）：停止
  const risk = riskStopOf(reconciled);
  if (risk !== null) return stopLiveOnRisk(deps, deployment, reconciled.snapshot, risk, delegation);
  snapshot = reconciled.snapshot;
  if (await pauseIfBlocked(bot)) return;
  // 回撤上限按对完账的收盘权益判，在跑脚本之前：触线就平仓停止，免得这根刚开仓又马上平掉（2026-11-07 大佬裁决）
  const equity = new LiveLedger(snapshot.live!.ledger).equity(latest.close).toFixed();
  deployment = { ...deployment, peakEquity: nextPeakEquity(deployment.peakEquity, equity) };
  const limit = deployment.maxDrawdownPct;
  if (limit !== null && drawdownBreached(deployment.peakEquity, equity, limit))
    return stopLiveOnRisk(
      deps,
      { ...deployment, lastClose: latest.close },
      snapshot,
      "drawdown",
      delegation,
    );
  if (paused) {
    // 暂停中：只往前记游标、最高权益和权益曲线，下一根收盘再判回撤（恢复时会重新预热脚本状态）
    saveAndNotify(deps, {
      deployment: {
        ...deployment,
        cursor: latest.time,
        lastClose: latest.close,
        nextRunAt: nextRunAfter(latest.time, config.interval),
      },
      change: {
        snapshot,
        events: [],
        equity: { time: latest.time + step, equity, buyAndHold: config.initialCapital },
      },
    });
    return;
  }
  const bundle = enterSandboxBundle(deps.repository, bucketStart(now, "1d"), deployment.versionId);
  // 收盘不晚于启动 / 恢复时刻的根只推进脚本状态（那时归档还没收录、之后才补上的）
  const tradeAfter = Math.max(deployment.startedAt, snapshot.live!.resumedAt ?? 0);
  for (const { candle, missingFrom, ...observations } of ready.bars) {
    // 接不上上一根、缺的根等够了（SIG-206）：记一条再跨过去，不无限卡住
    if (missingFrom !== undefined)
      saveAndNotify(deps, {
        deployment,
        change: {
          snapshot,
          events: [{ kind: "bars_missing", time: now, from: missingFrom, to: candle.time }],
          equity: null,
        },
      });
    const ledger: LiveLedger = new LiveLedger(snapshot.live!.ledger);
    const input = {
      config,
      market: market.value,
      snapshot,
      candle,
      funding: [],
      mode: "trade" as const,
      signalOnly: ledger.view(candle.close),
      ...versionDslVersion(deps.repository, deployment.versionId),
      ...observations,
    };
    const evaluated = await deps.sandbox.step({ bundle, versionId: deployment.versionId, input });
    const error = evaluated.ok
      ? evaluated.outcome.error
      : { ...evaluated.error, barTime: candle.time };
    if (evaluated.ok) snapshot = evaluated.outcome.snapshot;
    else {
      // 被沙箱掐掉时保留原 state / 指标，只补行情序列；不调用脚本、不走模拟账本。
      snapshot = {
        ...snapshot,
        signal: {
          ...snapshot.signal,
          bars: [...snapshot.signal.bars, Object.values(toSignalBar(candle))].slice(
            -(MAX_BARS_BACK + 1),
          ),
        },
      };
    }
    // 启动 / 恢复之后收盘的根才算连续出错（同模拟：预热、恢复时补上的根不算），成功一根清零（SIGLA-2049）
    const counted = barMode(candle.time, config.interval, tradeAfter) === "trade";
    if (counted)
      deployment = {
        ...deployment,
        consecutiveErrors: error === null ? 0 : deployment.consecutiveErrors + 1,
      };
    const trade = counted && candle.time === bucketStart(now, config.interval) - step;
    const position = ledger.snapshot().position;
    const pending: LiveBar = {
      candle,
      positionAtSignal:
        position === null
          ? null
          : {
              entryId: position.entryId,
              entryTime: position.entryTime,
              direction: position.direction,
            },
      intents: trade ? (evaluated.ok ? (evaluated.outcome.intents ?? []) : []) : [],
      intentIndex: 0,
      writes: [],
      writeIndex: 0,
      nextSeq: 0,
      denied: false,
      phase: trade ? "orders" : "done",
      error,
      uncertain: false,
    };
    snapshot = { ...snapshot, live: { ...snapshot.live!, ledger: ledger.snapshot(), pending } };
    saveAndNotify(deps, {
      deployment,
      change: {
        snapshot,
        events:
          error === null
            ? trade && evaluated.ok
              ? (evaluated.outcome.events.notifications ?? [])
              : []
            : [{ kind: "error", time: candle.time, error }],
        equity: null,
      },
    });
    if (trade && (await submitOrDefer(perMinuteActionLimit))) return;
    finish(candle);
    if (await pauseIfFaulted()) return;
  }
  if (ready.waitingForCandle === true) retryMissingCandle(deps, deployment, now);
  else if (ready.retryAt !== null) deps.deployments.reschedule(start.id, ready.retryAt);
}
