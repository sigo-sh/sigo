import type { EquityPoint } from "../domain/calculators/backtestSummary";
import { sampleEquityCurve } from "../domain/calculators/equitySample";
import { liveDeploymentCount } from "../domain/deployment/lifecycle";
import type { Deployment, DeploymentMode, DeploymentStatus } from "../domain/entities/deployment";
import {
  botProvenance,
  runConfigContentKey,
  strategyBotOf,
  summarizeVersion,
  type BacktestRecord,
  type StoredRunConfig,
  type StrategyBot,
  type StrategyScript,
  type StrategyVersion,
  type StrategyVersionSummary,
} from "../domain/entities/strategy";
import type { RunConfig } from "../domain/value-objects/runConfig";
import {
  unknownObservationMarket,
  type UnknownObservationMarket,
} from "./archive/candleObservations";
import { backtestDetails, type BacktestDeps, type RunBacktestResult } from "./backtests";
import {
  activeRunPerformance,
  NO_RUNS,
  type ActiveRun,
  type RunPerformance,
  type StrategyListSummary,
} from "./deployment/performance";
import type { DeploymentRepository, StrategyRepository } from "./ports";
import type {
  CreateScriptRequest,
  RunBacktestRequest,
  SaveScriptVersionRequest,
  ScriptBacktestRequest,
} from "./requests";
import {
  appendCompiledVersion,
  compileVersionSource,
  createRunConfig,
  createScript,
  type ScriptNotFound,
  type UseCaseDeps,
  type VersionSaveDeps,
} from "./strategyScripts";

// 编写入口的用例（SIGLA-1876，ADR-0231）：AI 经 Bot 写脚本、存版本、跑回测时用。strategy context 不知道调用方是谁（不开
// `/bot` 门），apps/strategy 的 `StrategyRpc` 按所有者 DO 转进来。

/** 概览里每条策略带的最近回测条数。 */
export const RECENT_BACKTEST_LIMIT = 5;

/** 概览只读两个仓储。 */
export interface OverviewDeps {
  readonly repository: StrategyRepository;
  readonly deployments: DeploymentRepository;
}

/** 列表还要按「今天」算今日收益（SIGLA-2186）。 */
export interface OverviewListDeps extends OverviewDeps {
  now(): number;
}

/** 活跃部署（运行中 + 暂停中）的摘要。 */
export type DeploymentSummary = Pick<
  Deployment,
  "id" | "versionId" | "status" | "pauseReason" | "startedAt"
>;

export interface StrategyOverviewItem {
  readonly script: StrategyScript;
  readonly versionCount: number;
  readonly latestVersion: StrategyVersionSummary | null;
  /** 活跃的模拟部署。 */
  readonly deployments: readonly DeploymentSummary[];
  /** 活跃的实盘部署（SIGLA-2056；契约只做加法，`deployments` 仍只有模拟）。 */
  readonly liveDeployments: readonly DeploymentSummary[];
}

/**
 * HTTP 策略列表的一条：概览 + 活跃部署的运行汇总，Live / Paper 分开（SIGLA-2186）。运行汇总只给界面用，`StrategyRpc` 的概览
 * 不带（Bot 用不到，也不必把迷你曲线经 service binding 传过去）。
 */
export interface StrategyListItem extends StrategyOverviewItem {
  readonly performance: RunPerformance;
  /** 各活跃部署的收益，新启动的在前（SIGLA-1881 列表逐行显示）。 */
  readonly activeRuns: readonly ActiveRun[];
  /** 最近一次回测（各版本合在一起，只带报告摘要）；没跑过为 null（SIGLA-1881）。 */
  readonly latestBacktest: BacktestRecord | null;
  /** 归属 Bot（SIGLA-2187）：建这条策略（第一版）的 Bot 与对话；模板 / 策略页建的、出处不明的为 null。 */
  readonly bot: StrategyBot | null;
  /** 从哪个官方模板建的（第一版的来源，SIGLA-1881 列表写「From template」）；不是模板建的为 null。 */
  readonly templateId: string | null;
}

/** 列表筛选（SIGLA-2187）：只要归属这个 Bot 的策略。 */
export interface StrategyListFilter {
  readonly botId?: string | undefined;
}

export interface StrategyOverview {
  readonly script: StrategyScript;
  readonly versions: readonly StrategyVersionSummary[];
  /** 要看的那个版本（缺省最新），带源码；还没有版本为 null。 */
  readonly version: Omit<StrategyVersion, "compiled"> | null;
  readonly runConfigs: readonly StoredRunConfig[];
  /** 最近的回测（各版本合在一起，新的在前）。 */
  readonly recentBacktests: readonly BacktestRecord[];
  /** 活跃的模拟部署。 */
  readonly deployments: readonly DeploymentSummary[];
  /** 活跃的实盘部署（SIGLA-2056）。 */
  readonly liveDeployments: readonly DeploymentSummary[];
}

/** 概览 + 归属 Bot；给了 `botId` 只留归属这个 Bot 的。 */
function overviewEntries(
  deps: OverviewDeps,
  filter: StrategyListFilter,
): {
  readonly item: StrategyOverviewItem;
  readonly bot: StrategyBot | null;
  readonly templateId: string | null;
}[] {
  const active = deps.deployments.listActive();
  return deps.repository.listScripts().flatMap((script) => {
    const versions = deps.repository.listVersions(script.id);
    const bot = strategyBotOf(versions);
    const origin = versions.find((version) => version.number === 1)?.origin;
    const templateId = origin?.kind === "official_template" ? origin.templateId : null;
    if (filter.botId !== undefined && bot?.botId !== filter.botId) return [];
    const item = {
      script,
      versionCount: versions.length,
      latestVersion: versions.at(-1) ?? null,
      deployments: deploymentsOf(active, script.id, "paper"),
      liveDeployments: deploymentsOf(active, script.id, "live"),
    };
    return [{ item, bot, templateId }];
  });
}

/** 名下全部策略的概览（按创建先后）；给了 `botId` 只留归属这个 Bot 的（SIGLA-2187）。 */
export function strategyOverviews(
  deps: OverviewDeps,
  filter: StrategyListFilter = {},
): StrategyOverviewItem[] {
  return overviewEntries(deps, filter).map(({ item }) => item);
}

export interface StrategyList {
  readonly scripts: readonly StrategyListItem[];
  /** 列表顶部的汇总（SIGLA-2186）。 */
  readonly summary: StrategyListSummary;
}

/**
 * 策略列表（HTTP `GET /scripts`）：概览 + 归属 Bot + 各自的运行汇总 + 列表里这些策略的活跃部署汇总（不筛 = 名下全部）。
 */
export function strategyList(
  deps: OverviewListDeps,
  filter: StrategyListFilter = {},
): StrategyList {
  const entries = overviewEntries(deps, filter);
  const runs = activeRunPerformance(deps, new Set(entries.map(({ item }) => item.script.id)));
  return {
    scripts: entries.map(({ item, bot, templateId }) => ({
      ...item,
      bot,
      templateId,
      performance: runs.byScript.get(item.script.id) ?? NO_RUNS,
      activeRuns: runs.runsByScript.get(item.script.id) ?? [],
      latestBacktest:
        deps.repository.listBacktests({ scriptId: item.script.id, limit: 1 })[0] ?? null,
    })),
    summary: runs.summary,
  };
}

/** 策略列表里一个在跑（运行中 + 暂停中）的部署：删 Bot 确认里列出来，一起停止时按它停（SIGLA-2190）。 */
export interface BotRunningDeployment {
  readonly deploymentId: string;
  readonly scriptId: string;
  readonly scriptName: string;
  readonly mode: DeploymentMode;
  readonly status: Exclude<DeploymentStatus, "stopped">;
  /** 收益率（%，十进制串）。 */
  readonly returnPct: string;
}

/** 策略列表里在跑的部署，一个部署一条（列表只带活跃部署，新启动的在前）。 */
export function runningDeploymentsOf(list: Pick<StrategyList, "scripts">): BotRunningDeployment[] {
  return list.scripts.flatMap((item) =>
    item.activeRuns.flatMap((run) =>
      run.deployment.status === "stopped"
        ? []
        : [
            {
              deploymentId: run.deployment.id,
              scriptId: item.script.id,
              scriptName: item.script.name,
              mode: run.deployment.mode,
              status: run.deployment.status,
              returnPct: run.returnPct,
            },
          ],
    ),
  );
}

/** 在跑部署的计数：部署几个、涉及几个策略、其中实盘几个（删 Bot 确认的提示语）。 */
export interface RunningDeploymentCounts {
  readonly deployments: number;
  readonly strategies: number;
  readonly live: number;
}

export function runningDeploymentCounts(
  deployments: readonly BotRunningDeployment[],
): RunningDeploymentCounts {
  return {
    deployments: deployments.length,
    strategies: new Set(deployments.map((deployment) => deployment.scriptId)).size,
    live: liveDeploymentCount(deployments),
  };
}

/** 在跑的部署连同计数（删 Bot 确认的列表与提示语，SIGLA-2190）。 */
export interface BotRunningDeployments {
  readonly deployments: readonly BotRunningDeployment[];
  readonly counts: RunningDeploymentCounts;
}

export function botRunningDeployments(list: Pick<StrategyList, "scripts">): BotRunningDeployments {
  const deployments = runningDeploymentsOf(list);
  return { deployments, counts: runningDeploymentCounts(deployments) };
}

/** 「某个 Bot 的策略」的一条（SIGLA-2187，Bot 资料页、删 Bot 提示用）。 */
export interface BotStrategy {
  readonly script: StrategyScript;
  /** 建这条策略的对话；不在某段对话里建的为 null（SIGLA-2188）。 */
  readonly threadId: string | null;
  /** 活跃部署数（运行中 + 暂停中：暂停中的实盘还挂着仓位与离场单）。 */
  readonly activeDeployments: number;
  /** 其中实盘的数。 */
  readonly liveDeployments: number;
}

/** 归属这个 Bot 的策略（按创建先后）。 */
export function botStrategies(deps: OverviewDeps, botId: string): BotStrategy[] {
  return overviewEntries(deps, { botId }).flatMap(({ item, bot }) =>
    bot === null
      ? []
      : [
          {
            script: item.script,
            threadId: bot.threadId,
            activeDeployments: item.deployments.length + item.liveDeployments.length,
            liveDeployments: item.liveDeployments.length,
          },
        ],
  );
}

export type StrategyOverviewResult =
  | { readonly ok: true; readonly overview: StrategyOverview }
  | { readonly ok: false; readonly error: "script_not_found" | "version_not_found" };

/** 一个策略的详情；指定的版本不属于这个策略也当找不到（id 只在本所有者、本策略内有效）。 */
export function strategyOverview(
  deps: OverviewDeps,
  request: { readonly scriptId: string; readonly versionId?: string | undefined },
): StrategyOverviewResult {
  const script = deps.repository.getScript(request.scriptId);
  if (script === null) return { ok: false, error: "script_not_found" };
  const versions = deps.repository.listVersions(script.id);
  const versionId = request.versionId ?? versions.at(-1)?.id;
  const version = versionId === undefined ? null : deps.repository.getVersion(versionId);
  if (request.versionId !== undefined && version?.scriptId !== script.id) {
    return { ok: false, error: "version_not_found" };
  }
  return {
    ok: true,
    overview: {
      script,
      versions,
      version: version === null ? null : withoutCompiled(version),
      runConfigs: deps.repository.listRunConfigs(script.id),
      recentBacktests: deps.repository.listBacktests({
        scriptId: script.id,
        limit: RECENT_BACKTEST_LIMIT,
      }),
      deployments: deploymentsOf(deps.deployments.listActive(), script.id, "paper"),
      liveDeployments: deploymentsOf(deps.deployments.listActive(), script.id, "live"),
    },
  };
}

function withoutCompiled(version: StrategyVersion): Omit<StrategyVersion, "compiled"> {
  const { compiled: _compiled, ...shown } = version;
  return shown;
}

function deploymentsOf(
  active: readonly Deployment[],
  scriptId: string,
  mode: Deployment["mode"],
): DeploymentSummary[] {
  return active
    .filter((deployment) => deployment.scriptId === scriptId && deployment.mode === mode)
    .map(({ id, versionId, status, pauseReason, startedAt }) => ({
      id,
      versionId,
      status,
      pauseReason,
      startedAt,
    }));
}

export type SaveScriptVersionResult =
  | { readonly ok: true; readonly script: StrategyScript; readonly version: StrategyVersion }
  | { readonly ok: false; readonly error: "script_not_found" }
  | UnknownObservationMarket
  | Extract<ReturnType<typeof compileVersionSource>, { ok: false }>;

/**
 * 存一个版本：给策略 id = 追加；给名字 = 新建策略连带 v1。先校验转译，通过了才建策略——校验不过不留空策略。
 */
export async function saveScriptVersion(
  deps: VersionSaveDeps,
  request: SaveScriptVersionRequest,
  transactionSync: <T>(operation: () => T) => T,
): Promise<SaveScriptVersionResult> {
  const existing = "scriptId" in request ? deps.repository.getScript(request.scriptId) : undefined;
  if (existing === null) return { ok: false, error: "script_not_found" };
  const content = compileVersionSource(request, deps.repository);
  if (!content.ok) return content;
  const unknown = await unknownObservationMarket(deps.archive, content.compiled.compiled);
  if (unknown !== null) return unknown;
  return transactionSync(() => {
    const script =
      "scriptId" in request
        ? deps.repository.getScript(request.scriptId)
        : createScript(deps, newScriptOf(request));
    if (script === null) return { ok: false, error: "script_not_found" };
    const version = appendCompiledVersion(
      deps,
      script.id,
      { ...content, origin: { kind: "user" } },
      botProvenance(request.bot),
    );
    return { ok: true, script, version };
  });
}

/** 没给策略 id 时请求里一定有名字（请求 schema 二选一）。 */
function newScriptOf(request: SaveScriptVersionRequest): CreateScriptRequest {
  if (!("name" in request)) throw new Error("a new strategy needs a name");
  return { name: request.name, description: request.description };
}

export type ScriptBacktestResult =
  | {
      readonly ok: true;
      readonly backtest: BacktestRecord;
      readonly reused: boolean;
      readonly script: StrategyScript;
      readonly version: StrategyVersionSummary;
      /** 降采样后的权益曲线（回测卡的迷你线）；失败的回测没有曲线，为空。 */
      readonly equity: readonly EquityPoint[];
    }
  | { readonly ok: false; readonly error: "version_not_found" | "unknown_market" }
  | UnknownObservationMarket
  | {
      readonly ok: false;
      readonly error: "quota_exceeded";
      /** 配额重置的时刻（下一个 UTC 日 00:00，ms）。 */
      readonly resetsAt: number;
    };

/**
 * 跑一次回测：运行配置给内容，同一个脚本下按内容找现成的、没有才新建；之后与 HTTP 入口走同一个排队的回测（复用、配额、
 * 大块进 R2 都一样）。市场先查一遍：AI 写错的币名不落成一份运行配置。找配置与建配置在同一段同步代码里，DO 输入闸保证同一
 * 所有者不会并发建出两份。
 */
export async function runBacktestWithConfig(
  deps: BacktestDeps,
  run: (request: RunBacktestRequest) => Promise<RunBacktestResult>,
  request: ScriptBacktestRequest,
): Promise<ScriptBacktestResult | ScriptNotFound> {
  const version = deps.repository.getVersion(request.versionId);
  if (version === null) return { ok: false, error: "version_not_found" };
  const script = deps.repository.getScript(version.scriptId);
  if (script === null) return { ok: false, error: "script_not_found" };
  if ((await deps.archive.market(request.config.coin)) === null) {
    return { ok: false, error: "unknown_market" };
  }
  const runConfig = findOrCreateRunConfig(deps, script.id, request.config);
  if (runConfig === null) return { ok: false, error: "script_not_found" };
  const { config: _config, ...range } = request;
  const result = await run({ ...range, versionId: version.id, runConfigId: runConfig.id });
  if (!result.ok) {
    if (result.error === "quota_exceeded") return result;
    if ("coin" in result) return result;
    // 配置刚找到或刚建好：回测说找不到它只能是存储坏了。
    if (result.error === "run_config_not_found") throw new Error("run config vanished");
    if (result.error === "script_not_found") return result;
    return { ok: false, error: result.error };
  }
  const details = await backtestDetails(deps, result.backtest.id);
  return {
    ok: true,
    backtest: result.backtest,
    reused: result.reused,
    script,
    version: summarizeVersion(version),
    equity: details.ok ? sampleEquityCurve(details.details.equityCurve) : [],
  };
}

/** RPC 沿用已有的版本找不到结果，兼容旧 Bot。 */
export async function runScriptBacktest(
  deps: BacktestDeps,
  run: (request: RunBacktestRequest) => Promise<RunBacktestResult>,
  request: ScriptBacktestRequest,
): Promise<ScriptBacktestResult> {
  const result = await runBacktestWithConfig(deps, run, request);
  return !result.ok && result.error === "script_not_found"
    ? { ok: false, error: "version_not_found" }
    : result;
}

/** 同一个脚本下按内容找现成的运行配置，没有才新建（回测与启动模拟部署共用，SIGLA-1880）。 */
export function findOrCreateRunConfig(
  deps: UseCaseDeps,
  scriptId: string,
  config: RunConfig,
): StoredRunConfig | null {
  if (deps.repository.getScript(scriptId) === null) return null;
  const key = runConfigContentKey(config);
  const existing = deps.repository
    .listRunConfigs(scriptId)
    .find((stored) => runConfigContentKey(stored.config) === key);
  if (existing !== undefined) return existing;
  return createRunConfig(deps, scriptId, config);
}
