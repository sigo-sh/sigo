import { bucketStart } from "../domain/archive/aggregation";
import type { TimeRange } from "../domain/archive/coverage";
import type { BacktestOutcome } from "../domain/engine/backtest";
import {
  backtestReuseKey,
  isTruncated,
  splitBacktestResult,
  type BacktestDetails,
  type BacktestRecord,
} from "../domain/entities/strategy";
import { compiledCandleReads } from "../domain/script/compiledScript";
import { resolveLookback } from "../domain/value-objects/lookback";
import {
  isMinuteTimeframe,
  TIMEFRAME_MS,
  type MinuteTimeframe,
  type Timeframe,
} from "../domain/value-objects/timeframe";
import { ENGINE_VERSION } from "../domain/value-objects/versions";
import {
  CANDLE_DATA_LIMIT_MESSAGE,
  candleObservationDigest,
  loadCandleObservations,
  unknownObservationMarket,
  type UnknownObservationMarket,
} from "./archive/candleObservations";
import type {
  BacktestDetailsStore,
  MarketArchive,
  ScriptSandbox,
  StrategyRepository,
} from "./ports";
import {
  takePage,
  type BacktestListQuery,
  type CursorPage,
  type RunBacktestRequest,
} from "./requests";
import { enterSandboxBundle } from "./sandboxBundle";
import type { ScriptNotFound, UseCaseDeps } from "./strategyScripts";

// 回测用例（spec §4）：取版本 → 取运行配置快照 → 定区间 → 读行情归档 → 结果复用 → 配额 → 在沙箱里跑引擎核心 → 摘要进
// 所有者 DO、大块结果进 R2。这里只做取数、判定与落库；脚本（官方模板也一样）只在沙箱里执行（SIGLA-1870）。
// - 区间：相对区间在发起时换算成具体时刻；数据段截到归档里有数据的部分（首根开盘 → 末根收盘），之后才追加进来的行不会
//   混进这条回测；缺了整根 K 线才标 `truncated`（`isTruncated`）。
// - 复现：记录用到的最大数据修订号（K 线、资金费、市场参数）——按它读归档即得到当时那份数据。
// - 复用：「同一次回测」（`backtestReuseKey`）直接返回已有那条，不重算、不计配额。请求的区间、运行配置 id 与「是否截断」
//   描述的是这次请求、不是结果，返回时按这次请求标注（库里那条仍记首次请求）。
// - 配额：每个所有者每个 UTC 日最多新跑 100 次（失败的回测也算，命中复用的不算）。
// - 沙箱包：所有者当天（UTC）跑过的版本打进同一个沙箱包（ADR-0227 第 3 条）；新跑一次才把版本记进去。
// - 并发：查复用 / 配额到落库之间要 await 沙箱，DO 的输入闸挡不住别的请求插进来——所以同一所有者的回测排成一队
//   （`createBacktestRunner`），前一个落完库后一个才开始判定。落库后再写 R2，R2 写失败就删掉这条记录（不占配额、不留没有
//   大块的回测）。

/** 每个所有者每个 UTC 日最多新跑的回测次数（spec §4）。 */
export const DAILY_BACKTEST_QUOTA = 100;

/**
 * 分钟周期一次回测最多读多长（SIG-206，spec §14.7）：1m 30 天（43,200 根）、5m 90 天（25,920 根）。本机实测 43,200 根 1m 整段
 * 回测 0.4–1.2 s CPU、行情约 5 MB，给单次回测 5 s CPU、沙箱 128 MB 内存与 RPC 载荷留足余量；也压住逐小时读 1m 归档的次数
 *（30 天 720 块、90 天 2,160 块）。超出的部分从起点截掉，数据段照常标 `truncated`。
 */
export const MINUTE_BACKTEST_MAX_SPAN_MS: Readonly<Record<MinuteTimeframe, number>> = {
  "1m": 30 * TIMEFRAME_MS["1d"],
  "5m": 90 * TIMEFRAME_MS["1d"],
};

/** 实际去归档读的区间：分钟周期截到最近的 {@link MINUTE_BACKTEST_MAX_SPAN_MS}，其余周期原样。 */
function readableRange(requested: TimeRange, interval: Timeframe): TimeRange {
  if (!isMinuteTimeframe(interval)) return requested;
  return {
    from: Math.max(requested.from, requested.to - MINUTE_BACKTEST_MAX_SPAN_MS[interval]),
    to: requested.to,
  };
}

export interface BacktestDeps extends UseCaseDeps {
  readonly archive: MarketArchive;
  readonly detailsStore: BacktestDetailsStore;
  readonly sandbox: ScriptSandbox;
}

export type RunBacktestResult =
  | { readonly ok: true; readonly backtest: BacktestRecord; readonly reused: boolean }
  | ScriptNotFound
  | {
      readonly ok: false;
      readonly error: "version_not_found" | "run_config_not_found" | "unknown_market";
    }
  | UnknownObservationMarket
  | {
      readonly ok: false;
      readonly error: "quota_exceeded";
      /** 配额重置的时刻（下一个 UTC 日 00:00，ms）。 */
      readonly resetsAt: number;
    };

export interface BacktestQuota {
  /** 这个 UTC 日已新跑的次数（失败的也算，命中复用的不算）。 */
  readonly used: number;
  readonly limit: number;
  /** 下一个 UTC 日 00:00（ms）。 */
  readonly resetsAt: number;
}

/** 所有者今天的回测配额：发起回测时据此拒绝，配额接口据此提示。 */
export function backtestQuota(repository: StrategyRepository, now: number): BacktestQuota {
  const dayStart = bucketStart(now, "1d");
  return {
    used: repository.countBacktestsSince(dayStart),
    limit: DAILY_BACKTEST_QUOTA,
    resetsAt: dayStart + TIMEFRAME_MS["1d"],
  };
}

function maxRevision(...revisions: (number | null)[]): number | null {
  return revisions.reduce<number | null>(
    (max, revision) =>
      revision === null ? max : max === null ? revision : Math.max(max, revision),
    null,
  );
}

function requestedRangeOf(request: RunBacktestRequest, now: number): TimeRange {
  return "lookback" in request
    ? resolveLookback(now, request.lookback)
    : { from: request.from, to: request.to };
}

async function runBacktest(
  deps: BacktestDeps,
  request: RunBacktestRequest,
): Promise<RunBacktestResult> {
  const version = deps.repository.getVersion(request.versionId);
  if (version === null) return { ok: false, error: "version_not_found" };
  if (deps.repository.getScript(version.scriptId) === null) {
    return { ok: false, error: "script_not_found" };
  }
  const runConfig = deps.repository.getRunConfig(request.runConfigId);
  if (runConfig === null || runConfig.scriptId !== version.scriptId) {
    return { ok: false, error: "run_config_not_found" };
  }
  const { config } = runConfig;
  const market = await deps.archive.market(config.coin);
  if (market === null) return { ok: false, error: "unknown_market" };
  const unknown = await unknownObservationMarket(deps.archive, version.compiled, config.coin);
  if (unknown !== null) return unknown;

  const now = deps.now();
  const requestedRange = requestedRangeOf(request, now);
  const readRange = readableRange(requestedRange, config.interval);
  const [candles, funding] = await Promise.all([
    deps.archive.candles(config.coin, config.interval, readRange.from, readRange.to),
    deps.archive.funding(config.coin, readRange.from, readRange.to),
  ]);
  const first = candles.rows[0];
  const last = candles.rows.at(-1);
  const range =
    first === undefined || last === undefined
      ? requestedRange
      : { from: first.time, to: last.time + TIMEFRAME_MS[config.interval] };
  const fundingRows = funding.rows.filter(
    (rate) => rate.time >= range.from && rate.time < range.to,
  );
  const reads = compiledCandleReads(version.compiled);
  const observations =
    reads.length > 0 && first !== undefined
      ? await loadCandleObservations(
          deps.archive,
          config,
          reads,
          first.time + TIMEFRAME_MS[config.interval],
          range.to,
          "backtest",
        )
      : undefined;
  const dataRevision = maxRevision(
    candles.revision,
    funding.revision,
    market.revision,
    observations?.revision ?? null,
  );
  const observationCoverage = observations?.marketObservationCoverage ?? [];
  const reuseKey = backtestReuseKey({
    versionId: version.id,
    config,
    range,
    fundingThrough: fundingRows.at(-1)?.time ?? null,
    dataRevision,
    engineVersion: ENGINE_VERSION,
    ...(observations == null
      ? {}
      : {
          candleObservationDigest: JSON.stringify([
            observationCoverage,
            await candleObservationDigest(observations.columns),
          ]),
        }),
  });
  const truncated = isTruncated(requestedRange, range, config.interval);
  if (deps.repository.getScript(version.scriptId) === null) {
    return { ok: false, error: "script_not_found" };
  }
  const existing = deps.repository.findBacktestByReuseKey(reuseKey);
  if (existing !== null) {
    const asRequested = { ...existing, runConfigId: runConfig.id, requestedRange, truncated };
    return { ok: true, backtest: asRequested, reused: true };
  }
  if (observations !== null) {
    const quota = backtestQuota(deps.repository, now);
    if (quota.used >= quota.limit) {
      return { ok: false, error: "quota_exceeded", resetsAt: quota.resetsAt };
    }
  }
  const dayStart = bucketStart(now, "1d");

  const engineOutcome: BacktestOutcome =
    observations === null
      ? {
          ok: false,
          error: {
            code: "observation_data_limit",
            message: CANDLE_DATA_LIMIT_MESSAGE,
            barTime: null,
            location: null,
          },
        }
      : await deps.sandbox.backtest({
          bundle: enterSandboxBundle(deps.repository, dayStart, version.id),
          versionId: version.id,
          input: {
            config,
            market: market.value,
            candles: candles.rows,
            funding: fundingRows,
            dslVersion: version.dslVersion,
            ...(observations === undefined ? {} : { candleColumns: observations.columns }),
          },
        });
  if (deps.repository.getScript(version.scriptId) === null) {
    return { ok: false, error: "script_not_found" };
  }
  let outcome: BacktestRecord["outcome"];
  let details: BacktestDetails | null = null;
  if (engineOutcome.ok) {
    const split = splitBacktestResult(engineOutcome.result, version.params.length);
    outcome = {
      status: "completed",
      result: {
        ...split.report,
        ...(observationCoverage.length === 0
          ? {}
          : { marketObservationCoverage: observationCoverage }),
      },
    };
    details = split.details;
  } else {
    outcome = { status: "failed", error: engineOutcome.error };
  }
  const backtest: BacktestRecord = {
    id: deps.newId(),
    versionId: version.id,
    runConfigId: runConfig.id,
    config,
    requestedRange,
    range,
    truncated,
    dataRevision,
    engineVersion: ENGINE_VERSION,
    createdAt: now,
    outcome,
  };
  deps.repository.saveBacktest(backtest, reuseKey);
  if (details !== null) {
    try {
      await deps.detailsStore.save(backtest.id, details);
    } catch (error) {
      deps.repository.deleteBacktest(backtest.id);
      throw error;
    }
  }
  return { ok: true, backtest, reused: false };
}

/**
 * 所有者 DO 里的回测入口：同一所有者的回测排成一队、一个跑完（落库）再判定下一个——同样的回测并发进来只跑一次，配额也不会
 * 被并发绕过。每个 DO 实例建一个。
 */
export function createBacktestRunner(
  deps: BacktestDeps,
): (request: RunBacktestRequest) => Promise<RunBacktestResult> {
  let queue: Promise<unknown> = Promise.resolve();
  return (request) => {
    const run = queue.then(() => runBacktest(deps, request));
    queue = run.catch(() => undefined);
    return run;
  };
}

export type BacktestListResult =
  | { readonly ok: true; readonly page: CursorPage<BacktestRecord> }
  | { readonly ok: false; readonly error: "script_not_found" | "version_not_found" };

/** 一个策略的回测历史（新的在前）；按版本筛时，版本不属于这个策略也当找不到（id 只在本所有者、本策略内有效）。 */
export function listBacktests(
  deps: Pick<UseCaseDeps, "repository">,
  scriptId: string,
  query: BacktestListQuery,
): BacktestListResult {
  if (deps.repository.getScript(scriptId) === null) return { ok: false, error: "script_not_found" };
  if (
    query.versionId !== undefined &&
    deps.repository.getVersion(query.versionId)?.scriptId !== scriptId
  ) {
    return { ok: false, error: "version_not_found" };
  }
  const rows = deps.repository.listBacktests({
    scriptId,
    versionId: query.versionId,
    before: query.before,
    limit: query.limit + 1,
  });
  return { ok: true, page: takePage(rows, query.limit, (backtest) => backtest.id) };
}

export type BacktestDetailsResult =
  | { readonly ok: true; readonly details: BacktestDetails }
  | { readonly ok: false; readonly error: "backtest_not_found" | "no_details" };

/** 回测的大块结果（权益曲线、逐笔交易…），从 R2 取。失败的回测没有大块。 */
export async function backtestDetails(
  deps: BacktestDeps,
  backtestId: string,
): Promise<BacktestDetailsResult> {
  const backtest = deps.repository.getBacktest(backtestId);
  if (backtest === null) return { ok: false, error: "backtest_not_found" };
  if (backtest.outcome.status !== "completed") return { ok: false, error: "no_details" };
  const details = await deps.detailsStore.load(backtestId);
  return details === null ? { ok: false, error: "no_details" } : { ok: true, details };
}
