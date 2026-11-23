import { bucketStart } from "../../domain/archive/aggregation";
import { DORMANCY_CHECK_INTERVAL_MS, isOwnerDormant } from "../../domain/deployment/lifecycle";
import {
  ARCHIVE_RETRY_MS,
  awaitsFunding,
  barMode,
  missingBarsSettled,
} from "../../domain/deployment/schedule";
import { pausedDeployment, settledBar } from "../../domain/deployment/transitions";
import { ledgerStep, voidStep, type StepOutcome } from "../../domain/engine/session";
import type { Deployment, DeploymentEvent } from "../../domain/entities/deployment";
import { queuedFirst } from "../../domain/live/openBudget";
import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import { ENGINE_VERSION, engineChangesSince } from "../../domain/value-objects/versions";
import type { SandboxBundle, SandboxStepInput } from "../ports";
import { enterSandboxBundle, versionDslVersion } from "../sandboxBundle";
import { retryMissingCandle } from "./archiveFreshness";
import { deploymentArchive, deploymentBars } from "./bars";
import { reportDeployments, saveAndNotify, type DeploymentDeps } from "./deps";
import { advanceLiveDeployment } from "./live/liveAdvance";
import { coveredCandleReads, stepObservations, versionCandleReads } from "./observations";

// 模拟部署的推进（所有者 DO 的 alarm，spec §5，SIGLA-1877 / SIGLA-1879）：
// - 每个到点的活跃部署从归档取游标之后已收盘的 K 线逐根推进：运行中的在沙箱里求值（单次求值的 CPU 上限），暂停中的只走
//   账本（不进沙箱）。漏掉的收盘（发版重启、alarm 晚到）一次补跑；归档还没收录就 30 秒后再看；交易的那根时段内的资金费
//   还没收录就等一等（最多到收盘后 30 分钟）。
// - 每根之后的生命周期判定（连续出错自动暂停、回撤到上限自动停止）在 domain（`settledBar`）。
// - 引擎升级后第一次推进，在部署上记一条升级与变更说明（spec §7）。
// - 推进完再看所有者是不是 30 天没打开过 App（每天最多查一次，查不到不算查过）：是就把运行中的部署全部暂停并通知——先推进
//   是为了让暂停之前已经收盘的那几根照常求值。

/** 某个部署这次没推进成（归档 / 沙箱平台故障）：30 秒后再试，错误交给外壳记日志。 */
export interface AdvanceFailure {
  readonly deploymentId: string;
  readonly error: unknown;
}

/** 推进一根：运行中的进沙箱求值（被掐掉 → 这根作废），暂停中的只走账本。 */
async function stepBar(
  deps: DeploymentDeps,
  deployment: Deployment,
  bundle: SandboxBundle | null,
  input: SandboxStepInput,
): Promise<StepOutcome> {
  if (deployment.status === "paused" || bundle === null) return ledgerStep(input);
  const result = await deps.sandbox.step({ bundle, versionId: deployment.versionId, input });
  return result.ok ? result.outcome : voidStep(input, result.error);
}

/** 引擎升级后第一次推进时记的那条升级事件；版本没变 → null。 */
function engineUpgrade(deployment: Deployment, now: number): DeploymentEvent | null {
  if (deployment.engineVersion === ENGINE_VERSION) return null;
  return {
    kind: "engine_upgraded",
    time: now,
    from: deployment.engineVersion,
    to: ENGINE_VERSION,
    changes: engineChangesSince(deployment.engineVersion),
  };
}

/** 把一个部署推进到归档里已收盘的最后一根（资金费没到的那根先停住）。 */
async function advanceDeployment(deps: DeploymentDeps, start: Deployment): Promise<void> {
  const { config } = start;
  const step = TIMEFRAME_MS[config.interval];
  const now = deps.now();
  const retry = () => deps.deployments.reschedule(start.id, now + ARCHIVE_RETRY_MS);
  const bars = await deploymentBars(deps, config.coin, config.interval, start.cursor + step);
  const { range } = bars;
  const from = start.cursor + step;
  const through = Math.min(range?.to ?? from, bucketStart(now, config.interval));
  if (range === null || through < from + step) return retryMissingCandle(deps, start, now);

  const [market, candles, funding] = await Promise.all([
    deps.archive.market(config.coin),
    bars.candles(from, through),
    deps.archive.funding(config.coin, from, through),
  ]);
  let snapshot = deps.deployments.snapshot(start.id);
  if (market === null || snapshot === null) return retry();
  if (candles.length === 0) return retryMissingCandle(deps, start, now);
  // 暂停中的只走账本、不进沙箱，用不到沙箱包。
  const bundle =
    start.status === "running"
      ? enterSandboxBundle(deps.repository, bucketStart(now, "1d"), start.versionId)
      : null;
  const reads =
    bundle === null
      ? []
      : await coveredCandleReads(
          deps.coverage,
          config.coin,
          versionCandleReads(deps.repository, start.versionId),
        );
  const fundingThrough = range.funding?.to ?? null;
  const dslVersion = versionDslVersion(deps.repository, start.versionId);
  let upgrade = engineUpgrade(start, now);
  let deployment = start;
  for (const candle of candles) {
    // 接不上上一根：没等够就等（不悄悄跳根），等够了跨过去（真推进这根时才记一条，等资金费 / 观察点时不重复记）
    const expected = deployment.cursor + step;
    const gap = candle.time !== expected;
    if (gap && (candle.time < expected || !missingBarsSettled(candle.time, now)))
      return retryMissingCandle(deps, deployment, now);
    const close = candle.time + step;
    const mode = barMode(candle.time, config.interval, deployment.startedAt);
    if (
      awaitsFunding({ time: candle.time, interval: config.interval, mode, fundingThrough, now })
    ) {
      return retry();
    }
    const observations =
      deployment.status === "running" && reads.length > 0
        ? await stepObservations(deploymentArchive(deps), config, reads, close, now)
        : {};
    if ("retryAt" in observations)
      return deps.deployments.reschedule(start.id, observations.retryAt);
    const through = snapshot.intrabarThrough;
    const hasCheckpoint = through !== undefined && through >= candle.time && through < close;
    const tiered =
      snapshot.ledger.armed.some(({ intent }) => intent.takeProfitTiers !== undefined) ||
      snapshot.ledger.exits.some((intent) => intent.takeProfitTiers !== undefined);
    const minuteFrom = hasCheckpoint ? through + TIMEFRAME_MS["1m"] : candle.time;
    const minuteBars =
      mode === "trade" && tiered && minuteFrom < close
        ? await deploymentBars(deps, config.coin, "1m", minuteFrom)
        : null;
    const coverage = minuteBars?.range;
    const covered = coverage != null && coverage.from <= minuteFrom && coverage.to >= close;
    // 盘中过账后不能拿整根 OHLC 重放，分钟尾巴没到先等归档。
    if (minuteBars !== null && hasCheckpoint && !covered && !missingBarsSettled(close, now))
      return retry();
    const minutes =
      minuteBars !== null && (covered || hasCheckpoint)
        ? await minuteBars.candles(minuteFrom, close)
        : [];
    const input: SandboxStepInput = {
      config,
      market: market.value,
      snapshot,
      candle,
      funding: funding.rows.filter((rate) => rate.time >= candle.time && rate.time < close),
      mode,
      ...(minutes.length > 0 ? { intrabarMinutes: minutes } : {}),
      stopOnLiquidation: true,
      ...dslVersion,
      ...observations,
    };
    if (gap)
      saveAndNotify(deps, {
        deployment,
        change: {
          snapshot,
          events: [{ kind: "bars_missing", time: now, from: expected, to: candle.time }],
          equity: null,
        },
      });
    const outcome = await stepBar(deps, deployment, bundle, input);
    const settled = settledBar({
      before: deployment,
      candle,
      mode,
      outcome,
      market: market.value,
      upgrade,
    });
    saveAndNotify(deps, settled);
    deployment = settled.deployment;
    snapshot = settled.change.snapshot;
    upgrade = null;
    if (deployment.status === "stopped") return;
  }
}

/**
 * 所有者 30 天没打开过 App：运行中的部署全部暂停并通知（每天最多查一次；查不到不暂停，也不算查过）。暂停了返回 true。
 */
async function pauseIfOwnerDormant(deps: DeploymentDeps): Promise<boolean> {
  const running = deps.deployments
    .listActive()
    .filter((item) => item.mode === "paper" && item.status === "running");
  if (running.length === 0) return false;
  const now = deps.now();
  const checked = deps.deployments.dormancyCheckedAt();
  if (checked !== null && now - checked < DORMANCY_CHECK_INTERVAL_MS) return false;
  const lastSeenAt = await deps.ownerLastSeen.lastSeenAt();
  if (lastSeenAt === null) return false;
  deps.deployments.markDormancyChecked(now);
  if (!isOwnerDormant(lastSeenAt, now)) return false;
  for (const deployment of running) {
    const snapshot = deps.deployments.snapshot(deployment.id);
    if (snapshot !== null) {
      saveAndNotify(deps, pausedDeployment(deployment, snapshot, "dormant", now));
    }
  }
  return true;
}

/** 到点的部署里开仓在排队的实盘部署先推进（SIGLA-2342 先到先发，`queuedFirst`）；只有一个实盘部署到点时不用读快照。 */
function queuedLiveFirst(deps: DeploymentDeps, due: readonly Deployment[]): Deployment[] {
  if (due.filter((item) => item.mode === "live").length < 2) return [...due];
  return queuedFirst(due, (item) =>
    item.mode === "live"
      ? (deps.deployments.snapshot(item.id)?.live?.pending?.deferredSince ?? null)
      : null,
  );
}

/** alarm：推进所有到点的活跃部署（某个部署推进失败不挡别的），再看所有者是否休眠。 */
export async function advanceDue(deps: DeploymentDeps): Promise<AdvanceFailure[]> {
  const due = queuedLiveFirst(
    deps,
    deps.deployments
      .listActive()
      .filter(
        (item) =>
          (item.mode === "paper" || deps.live?.enabled === true) &&
          item.nextRunAt !== null &&
          item.nextRunAt <= deps.now(),
      ),
  );
  const failures: AdvanceFailure[] = [];
  for (const deployment of due) {
    try {
      if (deployment.mode === "live") await advanceLiveDeployment(deps, deployment);
      else await advanceDeployment(deps, deployment);
    } catch (error) {
      deps.deployments.reschedule(deployment.id, deps.now() + ARCHIVE_RETRY_MS);
      failures.push({ deploymentId: deployment.id, error });
    }
  }
  const paused = await pauseIfOwnerDormant(deps);
  // 推进了就重报一次（下一根的触发区间变了）；启动 / 停止时那次如果没送到，这里也补上。
  if (due.length > 0 || paused) await reportDeployments(deps);
  return failures;
}
