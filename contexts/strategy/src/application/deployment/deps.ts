import { bucketStart } from "../../domain/archive/aggregation";
import type { IntrabarWatch } from "../../domain/archive/intrabarWatch";
import { deploymentNotices } from "../../domain/deployment/notices";
import { deploymentWatch } from "../../domain/deployment/watch";
import type { BacktestError } from "../../domain/engine/backtest";
import type { EngineSnapshot } from "../../domain/engine/session";
import type { Deployment, DeploymentTransition } from "../../domain/entities/deployment";
import { MAX_BARS_BACK } from "../../domain/signal/runtime";
import type { ArchiveCandle, MarketSpec } from "../../domain/value-objects/marketData";
import type { RunConfig } from "../../domain/value-objects/runConfig";
import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import { CANDLE_DATA_LIMIT_MESSAGE, loadCandleObservations } from "../archive/candleObservations";
import type { ArchiveCoverageReader } from "../archive/ports";
import type {
  DeploymentNotifier,
  DeploymentReporter,
  DeploymentRepository,
  MarketArchive,
  OwnerLastSeen,
  RecentMarketMinutes,
  RecentMinutesPort,
  ScriptSandbox,
} from "../ports";
import { enterSandboxBundle, versionDslVersion } from "../sandboxBundle";
import type { UseCaseDeps } from "../strategyScripts";
import { deploymentArchive, deploymentBars } from "./bars";
import type { LiveDeploymentDeps } from "./live/liveTrading";
import { versionCandleReads } from "./observations";

// 模拟部署用例的依赖与共用的几步（SIGLA-1877 / SIGLA-1879）。

export interface DeploymentDeps extends UseCaseDeps {
  readonly live?: LiveDeploymentDeps;
  readonly deployments: DeploymentRepository;
  readonly archive: MarketArchive;
  /** 归档覆盖范围：判断新收盘的 K 线、资金费收录到哪了。 */
  readonly coverage: ArchiveCoverageReader;
  /** 1m / 5m 部署接在归档末端之后的近期 1m（SIG-206）；不给就只读归档。 */
  readonly recentMinutes?: RecentMinutesPort;
  readonly recentMarketMinutes?: RecentMarketMinutes;
  readonly sandbox: ScriptSandbox;
  readonly reporter: DeploymentReporter;
  readonly notifier: DeploymentNotifier;
  readonly ownerLastSeen: OwnerLastSeen;
}

/** 预热时脚本出错或被沙箱掐掉：带出错位置，供 AI 修改。 */
export interface ScriptFailed {
  readonly ok: false;
  readonly error: "script_failed";
  readonly failure: BacktestError;
}

/**
 * 把活跃部署的交易币和运行中脚本观察的币报给采集 DO，收盘时优先采集。盘中检查仍按部署的交易币和触发区间比对。
 */
export async function reportDeployments(deps: DeploymentDeps): Promise<void> {
  const active = deps.deployments.listActive();
  const markets = new Map<string, MarketSpec | null>();
  const watches: IntrabarWatch[] = [];
  for (const deployment of active) {
    if (deployment.mode === "live") continue;
    const { coin } = deployment.config;
    const snapshot = deps.deployments.snapshot(deployment.id);
    if (!markets.has(coin)) markets.set(coin, (await deps.archive.market(coin))?.value ?? null);
    const market = markets.get(coin);
    if (snapshot === null || market == null) continue;
    const watch = deploymentWatch(deployment, snapshot, market);
    if (watch !== null) watches.push(watch);
  }
  const coins = new Set(active.map((item) => item.config.coin));
  for (const deployment of active) {
    if (deployment.status !== "running") continue;
    for (const [, coin] of versionCandleReads(deps.repository, deployment.versionId)) {
      if (coin !== null) coins.add(coin);
    }
  }
  await deps.reporter.report({ coins: [...coins].sort(), watches });
}

/** 部署与它的引擎快照；不存在 → null。 */
export function loadDeployment(
  deps: DeploymentDeps,
  deploymentId: string,
): { readonly deployment: Deployment; readonly snapshot: EngineSnapshot } | null {
  const deployment = deps.deployments.get(deploymentId);
  const snapshot = deps.deployments.snapshot(deploymentId);
  return deployment === null || snapshot === null ? null : { deployment, snapshot };
}

/** 写下部署的一次状态转换，这次事件对应的通知在同一事务里入 outbox。 */
export function saveAndNotify(
  deps: DeploymentDeps,
  { deployment, change }: DeploymentTransition,
): void {
  const scriptName = deps.repository.getScript(deployment.scriptId)?.name ?? deployment.config.coin;
  const notices = deploymentNotices(deployment, scriptName, change.events);
  deps.deployments.save(
    deployment,
    change,
    notices.length > 0 ? () => deps.notifier.notify(notices) : undefined,
  );
}

export type WarmedSnapshot =
  /** `last` = 预热到的最后一根（启动时它就是部署的游标）。 */
  | { readonly ok: true; readonly snapshot: EngineSnapshot; readonly last: ArchiveCandle }
  | { readonly ok: false; readonly error: "no_market_data" }
  | ScriptFailed;

/**
 * 用某个版本把归档里开盘早于 `through` 的最近 MAX_BARS_BACK 根（再早的脚本也看不到）预热一遍：启动时预热到最后一根已收盘的，
 * 恢复 / 换版本时预热到部署推进到的那根。
 */
export async function warmUp(
  deps: DeploymentDeps,
  versionId: string,
  config: RunConfig,
  through: number,
): Promise<WarmedSnapshot> {
  const [market, bars] = await Promise.all([
    deps.archive.market(config.coin),
    deploymentBars(deps, config.coin, config.interval),
  ]);
  const { range } = bars;
  if (market === null || range === null) return { ok: false, error: "no_market_data" };
  const end = Math.min(range.to, through);
  const from = Math.max(range.from, end - MAX_BARS_BACK * TIMEFRAME_MS[config.interval]);
  const history = await bars.candles(from, end);
  const first = history[0];
  const last = history.at(-1);
  if (first === undefined || last === undefined) return { ok: false, error: "no_market_data" };
  const reads = versionCandleReads(deps.repository, versionId);
  const step = TIMEFRAME_MS[config.interval];
  const observations =
    reads.length === 0
      ? undefined
      : await loadCandleObservations(
          deploymentArchive(deps),
          config,
          reads,
          first.time + step,
          last.time + step,
          "warmup",
        );
  if (observations === null) {
    return {
      ok: false,
      error: "script_failed",
      failure: {
        code: "observation_data_limit",
        message: CANDLE_DATA_LIMIT_MESSAGE,
        barTime: null,
        location: null,
      },
    };
  }
  const warmed = await deps.sandbox.warmup({
    bundle: enterSandboxBundle(deps.repository, bucketStart(deps.now(), "1d"), versionId),
    versionId,
    input: {
      config,
      market: market.value,
      candles: history,
      ...versionDslVersion(deps.repository, versionId),
      ...(observations === undefined ? {} : { candleColumns: observations.columns }),
    },
  });
  if (!warmed.ok) return { ok: false, error: "script_failed", failure: warmed.error };
  return { ok: true, snapshot: warmed.snapshot, last };
}
