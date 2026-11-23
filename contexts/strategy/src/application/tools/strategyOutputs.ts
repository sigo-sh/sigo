import type { StrategyBacktestCard } from "@sigla/agent-tooling";

import type {
  BacktestRecord,
  DeploymentSummary,
  ScriptBacktestResult,
  StoredRunConfig,
  StrategyOverview,
  StrategyOverviewItem,
  StrategyVersionSummary,
} from "../../server";
import { structuredDefinitionOutput } from "./customObservationOutputs";
import { StrategyBacktestCardSchema } from "./strategyTools";

// strategy Worker 的结果 → 给模型的输出与回测卡（SIGLA-1876）。只挑字段、换名字（scriptId → strategyId：模型侧统一叫
// strategy）、ms → ISO；数字照抄报告的十进制串，不重算（平台规则：模型引用的数字只能照抄 tool 结果）。

type Completed = Extract<ScriptBacktestResult, { readonly ok: true }>;

const iso = (time: number): string => new Date(time).toISOString();

function versionView(version: StrategyVersionSummary) {
  return { versionId: version.id, number: version.number, createdAt: iso(version.createdAt) };
}

function deploymentView(deployment: DeploymentSummary) {
  return {
    deploymentId: deployment.id,
    versionId: deployment.versionId,
    status: deployment.status,
    pauseReason: deployment.pauseReason,
    startedAt: iso(deployment.startedAt),
  };
}

export function strategyListOutput(items: readonly StrategyOverviewItem[]) {
  return {
    strategies: items.map((item) => ({
      strategyId: item.script.id,
      name: item.script.name,
      description: item.script.description,
      versionCount: item.versionCount,
      latestVersion: item.latestVersion === null ? null : versionView(item.latestVersion),
      paperDeployments: item.deployments.map(deploymentView),
      liveDeployments: item.liveDeployments.map(deploymentView),
    })),
  };
}

/** 回测的错误：出错的 K 线时刻 + 源码行列（与源码无关为 null）。 */
function backtestError(backtest: BacktestRecord) {
  if (backtest.outcome.status !== "failed") return null;
  const { code, message, barTime, location, observation } = backtest.outcome.error;
  return {
    code,
    message,
    bar: barTime === null ? null : iso(barTime),
    line: location?.line ?? null,
    column: location?.column ?? null,
    // 出错在自定义观察点的代码里（SIG-202）：哪个观察点、库里哪条哪个修订，行列相对它自己的代码
    ...(observation === undefined ? {} : { observation }),
  };
}

/** 回测的几个关键指标（失败的回测全为 null）：历史行与回测卡共用。 */
function headlineOf(backtest: BacktestRecord) {
  const summary = backtest.outcome.status === "completed" ? backtest.outcome.result.summary : null;
  return {
    totalReturnPct: summary?.totalReturnPct ?? null,
    maxDrawdownPct: summary?.maxDrawdownPct ?? null,
    winRatePct: summary?.winRatePct ?? null,
    tradeCount: summary?.tradeCount ?? null,
    buyAndHoldReturnPct: summary?.buyAndHold.returnPct ?? null,
    liquidations: summary?.liquidations ?? null,
  };
}

function sampleComparisonOf(
  backtest: BacktestRecord,
): Pick<StrategyBacktestCard, "sampleComparison"> {
  if (backtest.outcome.status !== "completed") return {};
  const comparison = backtest.outcome.result.sampleComparison;
  if (comparison === undefined) return {};
  return {
    sampleComparison:
      comparison === null ? null : { ...comparison, splitAt: iso(comparison.splitAt) },
  };
}

/** 出错位置（错误码 + 源码行列，不带原因）：历史行与回测卡共用。 */
function errorLocationOf(backtest: BacktestRecord) {
  const error = backtestError(backtest);
  return error === null ? null : { code: error.code, line: error.line, column: error.column };
}

/** 历史回测的一行摘要（`get_strategy`）。 */
function backtestRow(backtest: BacktestRecord) {
  const { totalReturnPct, maxDrawdownPct, winRatePct, tradeCount } = headlineOf(backtest);
  return {
    backtestId: backtest.id,
    versionId: backtest.versionId,
    createdAt: iso(backtest.createdAt),
    status: backtest.outcome.status,
    coin: backtest.config.coin,
    interval: backtest.config.interval,
    leverage: backtest.config.leverage,
    dataRange: { from: iso(backtest.range.from), to: iso(backtest.range.to) },
    truncated: backtest.truncated,
    totalReturnPct,
    maxDrawdownPct,
    winRatePct,
    tradeCount,
    error: errorLocationOf(backtest),
  };
}

function runConfigView(stored: StoredRunConfig) {
  return { runConfigId: stored.id, config: stored.config };
}

type VersionDetail = ReturnType<typeof versionView> &
  Pick<NonNullable<StrategyOverview["version"]>, "params"> & {
    readonly source?: string;
    readonly definition?: ReturnType<typeof structuredDefinitionOutput>;
  };

export function strategyDetailOutput(overview: StrategyOverview) {
  const { script, version } = overview;
  const versionDetail: VersionDetail | null =
    version === null
      ? null
      : {
          ...versionView(version),
          params: version.params,
          ...(version.definition === undefined
            ? { source: version.source }
            : { definition: structuredDefinitionOutput(version.definition) }),
        };
  return {
    strategy: {
      strategyId: script.id,
      name: script.name,
      description: script.description,
      createdAt: iso(script.createdAt),
    },
    versions: overview.versions.map((summary) => ({
      ...versionView(summary),
      origin: summary.origin.kind,
    })),
    version: versionDetail,
    runConfigs: overview.runConfigs.map(runConfigView),
    recentBacktests: overview.recentBacktests.map(backtestRow),
    paperDeployments: overview.deployments.map(deploymentView),
    liveDeployments: overview.liveDeployments.map(deploymentView),
  };
}

/** `run_backtest` 给模型的完整摘要：报告摘要全量（含多空、费用、资金费、强平），逐笔与曲线在策略页。 */
function backtestOutput(result: Completed) {
  const { backtest, script, version } = result;
  const completed = backtest.outcome.status === "completed" ? backtest.outcome.result : null;
  const coverage = completed?.marketObservationCoverage;
  return {
    backtestId: backtest.id,
    reused: result.reused,
    status: backtest.outcome.status,
    strategyId: script.id,
    strategyName: script.name,
    versionId: version.id,
    versionNumber: version.number,
    config: backtest.config,
    requestedRange: {
      from: iso(backtest.requestedRange.from),
      to: iso(backtest.requestedRange.to),
    },
    dataRange: {
      from: iso(backtest.range.from),
      to: iso(backtest.range.to),
      ...(completed === null ? {} : { bars: completed.period.bars }),
    },
    truncated: backtest.truncated,
    dataRevision: backtest.dataRevision,
    engineVersion: backtest.engineVersion,
    paramValues: completed?.paramValues ?? null,
    summary: completed?.summary ?? null,
    ...sampleComparisonOf(backtest),
    ...(coverage === undefined
      ? {}
      : {
          marketObservationCoverage: coverage.map(({ coin, source, startedAt }) => ({
            coin,
            source,
            startedAt: startedAt === null ? null : iso(startedAt),
          })),
        }),
    openPosition: completed?.openPosition ?? null,
    error: backtestError(backtest),
  };
}

/** 回测卡（基础版）：摘要指标 + 降采样权益；出口按 zod 校验，形状漂移在这里失败、不进线程。 */
function backtestCard(result: Completed): StrategyBacktestCard {
  const { backtest, script, version } = result;
  return StrategyBacktestCardSchema.parse({
    kind: "strategy.backtest",
    backtestId: backtest.id,
    strategyId: script.id,
    strategyName: script.name,
    versionNumber: version.number,
    coin: backtest.config.coin,
    interval: backtest.config.interval,
    leverage: backtest.config.leverage,
    from: iso(backtest.range.from),
    to: iso(backtest.range.to),
    truncated: backtest.truncated,
    status: backtest.outcome.status,
    ...headlineOf(backtest),
    ...sampleComparisonOf(backtest),
    equity: result.equity.map((point) => point.equity),
    error: errorLocationOf(backtest),
  });
}

export function backtestToolOutput(result: Completed) {
  return { backtest: backtestOutput(result), cards: [backtestCard(result)] };
}
