import { bucketStart } from "../../domain/archive/aggregation";
import {
  backtestSample,
  liveDrawdownInRange,
  liveNotional,
  type BacktestSample,
} from "../../domain/calculators/liveStartInputs";
import { MAX_ACTIVE_DEPLOYMENTS } from "../../domain/deployment/lifecycle";
import { isArchiveCloseStale, nextRunAfter } from "../../domain/deployment/schedule";
import type { Deployment } from "../../domain/entities/deployment";
import {
  USER_PROVENANCE,
  type BacktestRecord,
  type Provenance,
  type StoredRunConfig,
  type StrategyVersion,
} from "../../domain/entities/strategy";
import { emptyLiveLedger } from "../../domain/live/ledger";
import type { RunConfig } from "../../domain/value-objects/runConfig";
import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import { ENGINE_VERSION } from "../../domain/value-objects/versions";
import { unknownObservationMarket } from "../archive/candleObservations";
import type { StartLiveDeploymentRequest } from "../requests";
import type { ScriptNotFound } from "../strategyScripts";
import { archiveStartProblem, MARKET_DATA_STALE } from "./archiveFreshness";
import type { DeploymentBarSources } from "./bars";
import { reportDeployments, warmUp, type DeploymentDeps } from "./deps";
import { livePreflight } from "./live/livePreflight";
import type {
  LiveAccountState,
  LiveDeploymentDeps,
  LiveReadiness,
  StrategySessionClient,
} from "./live/liveTrading";

export interface LiveStartReason {
  readonly code:
    | "live_disabled"
    | "phone_only"
    | "quota_exceeded"
    | "deployment_not_found"
    | "source_not_paper"
    | "version_not_found"
    | "run_config_not_found"
    | "backtest_required"
    | "bot_unavailable"
    | "network_mismatch"
    | "approval_not_auto"
    | "delegation_inactive"
    | "delegation_expiring"
    | "master_address_missing"
    | "kill_switch"
    | "position_exists"
    | "open_orders_exist"
    | "live_deployment_exists"
    | "order_notional_exceeded"
    | "leverage_exceeded"
    | "insufficient_usdc"
    | "account_unavailable"
    | "drawdown_required"
    | "drawdown_out_of_range"
    | "no_market_data"
    | "unknown_market"
    | "leverage_exceeds_market"
    | "script_failed"
    | "set_leverage_failed"
    | "storage_failed";
  readonly message: string;
  readonly archiveStale?: true;
  readonly retryAfter?: number;
}

export interface LiveStartWarning {
  readonly code: "daily_notional_low";
  readonly message: string;
}

export type StartLiveDeploymentResult =
  | {
      readonly ok: true;
      readonly deployment: Deployment;
      readonly warnings: readonly LiveStartWarning[];
    }
  | {
      readonly ok: false;
      readonly error: LiveStartReason["code"];
      readonly reasons: readonly LiveStartReason[];
      readonly warnings: readonly LiveStartWarning[];
    };

export type LiveStartRejection = Extract<StartLiveDeploymentResult, { readonly ok: false }>;

/** 没开成：第一条原因作错误码，全部原因一并带回。启动与 Bot 建卡前检查共用。 */
export function rejectLiveStart(
  reasons: readonly LiveStartReason[],
  warnings: readonly LiveStartWarning[] = [],
): LiveStartRejection {
  return { ok: false, error: reasons[0]!.code, reasons, warnings };
}
const rejected = rejectLiveStart;

export const LIVE_DISABLED: LiveStartReason = {
  code: "live_disabled",
  message: "Live trading is not enabled",
};

/** 活跃部署（模拟 + 实盘）满了：启动与 Bot 建卡前检查共用。 */
export function liveQuotaReasons(deps: Pick<DeploymentDeps, "deployments">): LiveStartReason[] {
  return deps.deployments.listActive().length >= MAX_ACTIVE_DEPLOYMENTS
    ? [
        {
          code: "quota_exceeded",
          message: "At most 10 running or paused paper and live deployments; stop one first",
        },
      ]
    : [];
}

/** 实盘回撤上限（%）缺省值。 */
export const DEFAULT_LIVE_MAX_DRAWDOWN_PCT = "30";

/**
 * 版本与运行配置定了之后的启动检查（SIGLA-2043；Bot 建确认卡前也用，SIGLA-2056；App 开实盘的检查步也用，SIGLA-2053）：回撤上限、
 * 同币同周期回测过、这个币上没有别的实盘部署、币在归档里且杠杆不超上限、Bot 风控与 HL 账户预检。只读。回撤上限缺省 30%
 *（null = 没设，不允许）。连同判定时读到的东西一并返回。
 */
export async function liveStartChecks(
  deps: Pick<DeploymentDeps, "repository" | "deployments" | "now"> & DeploymentBarSources,
  live: LiveDeploymentDeps,
  input: {
    readonly versionId: string;
    readonly config: RunConfig;
    readonly maxDrawdownPct: string | null | undefined;
    readonly starting?: "check" | "write";
  },
): Promise<{
  readonly maxDrawdownPct: string;
  /** 单笔名义上限 = 实盘资金 × 杠杆（预检按它查，启动时写进部署覆盖）与一次开平的名义。 */
  readonly notional: ReturnType<typeof liveNotional>;
  /** 委托绑定的主账户（预检读到的；启动后存进部署）。 */
  readonly masterAddress: string | null;
  readonly reasons: LiveStartReason[];
  readonly warnings: LiveStartWarning[];
  /** 这个版本在同币同周期上最近一次成功的回测。 */
  readonly backtest: BacktestRecord | null;
  /** 这次回测的样本量与「偏少」标记（SIGLA-2271，只提示不拦）；没回测过为 null。 */
  readonly backtestSample: BacktestSample | null;
  /** 这个币上已有的活跃实盘部署。 */
  readonly liveOnCoin: Deployment | null;
  /** 读到的 Bot 风控与主账户状态（读不到为 null）。 */
  readonly readiness: LiveReadiness | null;
  readonly account: LiveAccountState | null;
}> {
  const { config } = input;
  const reasons: LiveStartReason[] = [];
  const [version] = deps.repository.getExecutableVersions([input.versionId]);
  if (version !== undefined) {
    const unknown = await unknownObservationMarket(deps.archive, version.compiled, config.coin);
    if (unknown !== null)
      reasons.push({
        code: unknown.error,
        message: `No archived market data for observation coin ${unknown.coin}`,
      });
  }
  const maxDrawdownPct =
    input.maxDrawdownPct === undefined ? DEFAULT_LIVE_MAX_DRAWDOWN_PCT : input.maxDrawdownPct;
  if (maxDrawdownPct === null)
    reasons.push({ code: "drawdown_required", message: "Live deployments require a drawdown cap" });
  else if (!liveDrawdownInRange(maxDrawdownPct)) {
    reasons.push({
      code: "drawdown_out_of_range",
      message: "The live drawdown cap must be between 5% and 90%",
    });
  }
  const backtest = deps.repository.latestCompletedBacktest(
    input.versionId,
    config.coin,
    config.interval,
  );
  if (backtest === null) {
    reasons.push({
      code: "backtest_required",
      message: "Complete a backtest of this version on the same coin and timeframe first",
    });
  }
  const liveOnCoin =
    deps.deployments
      .listActive()
      .find((item) => item.mode === "live" && item.config.coin === config.coin) ?? null;
  if (liveOnCoin !== null) {
    reasons.push({
      code: "live_deployment_exists",
      message: "Stop the running or paused live deployment on this coin first",
    });
  }
  const market = await deps.archive.market(config.coin);
  if (market === null)
    reasons.push({ code: "no_market_data", message: "No archived market data for this coin" });
  else {
    if (config.leverage > market.value.maxLeverage)
      reasons.push({
        code: "leverage_exceeds_market",
        message: "Leverage exceeds the market limit",
      });
    const archiveProblem = await archiveStartProblem(deps, config, deps.now());
    if (archiveProblem !== null) reasons.push(archiveProblem);
  }
  const notional = liveNotional(config.initialCapital, config.leverage);
  const checked = await livePreflight(live, config, deps.now, { ...input, maxDrawdownPct });
  reasons.push(...checked.reasons);
  // maxDrawdownPct 为 null 时 reasons 里一定有 drawdown_required，调用方不会用到这里的缺省值
  return {
    maxDrawdownPct: maxDrawdownPct ?? DEFAULT_LIVE_MAX_DRAWDOWN_PCT,
    notional,
    masterAddress: checked.masterAddress,
    reasons,
    warnings: checked.warnings,
    backtest,
    backtestSample:
      backtest?.outcome.status === "completed"
        ? backtestSample(backtest.range, backtest.outcome.result.summary.tradeCount)
        : null,
    liveOnCoin,
    readiness: checked.readiness,
    account: checked.account,
  };
}

/** 开实盘的来源：照一个模拟部署另建，或直接给版本 + 运行配置（启动与开实盘检查共用）。 */
export type LiveStartSource =
  | { readonly fromDeploymentId: string }
  | { readonly versionId: string; readonly runConfigId: string };

/** 来源解析不了的原因。 */
export type LiveSourceError =
  "deployment_not_found" | "source_not_paper" | "version_not_found" | "run_config_not_found";

/** 把来源解析成版本、运行配置与（照抄时的）模拟部署；解析不了给出原因。 */
export function resolveLiveSource(
  deps: Pick<DeploymentDeps, "repository" | "deployments">,
  request: {
    readonly fromDeploymentId?: string | undefined;
    readonly versionId?: string | undefined;
    readonly runConfigId?: string | undefined;
  },
):
  | {
      readonly ok: true;
      readonly source: Deployment | null;
      readonly version: StrategyVersion;
      readonly stored: StoredRunConfig;
    }
  | {
      readonly ok: false;
      readonly reason: LiveStartReason & { readonly code: LiveSourceError };
    }
  | ScriptNotFound {
  const source =
    request.fromDeploymentId === undefined ? null : deps.deployments.get(request.fromDeploymentId);
  if (request.fromDeploymentId !== undefined && source === null)
    return {
      ok: false,
      reason: { code: "deployment_not_found", message: "Source deployment not found" },
    };
  if (source !== null && source.mode !== "paper")
    return {
      ok: false,
      reason: {
        code: "source_not_paper",
        message: "Only a paper deployment can prefill a live deployment",
      },
    };
  const version = deps.repository.getVersion(source?.versionId ?? request.versionId!);
  if (version === null)
    return {
      ok: false,
      reason: { code: "version_not_found", message: "Strategy version not found" },
    };
  if (deps.repository.getScript(version.scriptId) === null) {
    return { ok: false, error: "script_not_found" };
  }
  const stored = deps.repository.getRunConfig(source?.runConfigId ?? request.runConfigId!);
  if (stored === null || stored.scriptId !== version.scriptId)
    return {
      ok: false,
      reason: {
        code: "run_config_not_found",
        message: "Run configuration not found for this strategy",
      },
    };
  return { ok: true, source, version, stored };
}

/** 创建即启动：预检全部通过 → Bot 设逐仓杠杆 → 另建部署; 任何拒绝都不占活跃配额。 */
export async function startLiveDeployment(
  deps: DeploymentDeps,
  request: StartLiveDeploymentRequest,
  client: StrategySessionClient,
  /** 谁发起的（SIGLA-2187）：缺省是 App 里的所有者自己，Bot 确认卡发起的由编写入口传 Bot 出处。 */
  provenance: Provenance | null = USER_PROVENANCE,
): Promise<StartLiveDeploymentResult | ScriptNotFound> {
  const resolved = resolveLiveSource(deps, request);
  if ("error" in resolved) return resolved;
  const live = deps.live;
  if (live?.enabled !== true) return rejected([LIVE_DISABLED]);
  const reasons: LiveStartReason[] = [];
  const warnings: LiveStartWarning[] = [];
  if (client !== "mobile")
    reasons.push({ code: "phone_only", message: "Start live deployments on your phone" });
  reasons.push(...liveQuotaReasons(deps));
  if (!resolved.ok) return rejected([...reasons, resolved.reason]);
  const { source, version, stored } = resolved;
  const original = source?.config ?? stored.config;
  const config = { ...original, initialCapital: request.capital ?? original.initialCapital };
  const now = deps.now();
  const checked = await liveStartChecks(deps, live, {
    versionId: version.id,
    config,
    maxDrawdownPct: request.maxDrawdownPct,
    starting: "write",
  });
  reasons.push(...checked.reasons);
  warnings.push(...checked.warnings);
  if (reasons.length > 0) return rejected(reasons, warnings);
  const { maxDrawdownPct, notional } = checked;
  // 开实盘授权（SIG-90）：Bot 路径带手机上批的那份；手机会话直开的由 strategy 向执行环境要一份。要不到不启动。
  let { grantId } = request;
  if (grantId === undefined) {
    try {
      ({ grantId } = await live.gateway.grantLiveStart(live.owner, {
        coin: config.coin,
        scriptVersion: version.id,
      }));
    } catch {
      return rejected(
        [{ code: "bot_unavailable", message: "Trading service is unavailable; try again later" }],
        warnings,
      );
    }
  }
  // 拿到授权之后的拒绝 / 抛错都要把它退掉（尽力而为，SIG-47）：手机直开的授权是这里刚要的，没人会再用它
  const deploymentId = deps.newId();
  let warmed: Awaited<ReturnType<typeof warmUp>>;
  try {
    warmed = await warmUp(deps, version.id, config, bucketStart(now, config.interval));
  } catch (error) {
    await retireQuietly(live, deploymentId, grantId);
    throw error;
  }
  if (!warmed.ok) {
    await retireQuietly(live, deploymentId, grantId);
    return rejected(
      [
        {
          code: warmed.error,
          message:
            warmed.error === "script_failed"
              ? warmed.failure.message
              : "No archived candles for warmup",
        },
      ],
      warnings,
    );
  }
  if (isArchiveCloseStale(warmed.last.time + TIMEFRAME_MS[config.interval], now, config.interval)) {
    await retireQuietly(live, deploymentId, grantId);
    return rejected([MARKET_DATA_STALE], warnings);
  }
  const deployment: Deployment = {
    id: deploymentId,
    mode: "live",
    scriptId: version.scriptId,
    versionId: version.id,
    runConfigId: stored.id,
    config,
    status: "running",
    pauseReason: null,
    stopReason: null,
    startedAt: now,
    stoppedAt: null,
    cursor: warmed.last.time,
    lastClose: warmed.last.close,
    nextRunAt: nextRunAfter(warmed.last.time, config.interval),
    maxDrawdownPct,
    peakEquity: config.initialCapital,
    consecutiveErrors: 0,
    muted: false,
    engineVersion: ENGINE_VERSION,
    provenance,
  };
  try {
    const outcome = await live.gateway.submit(live.owner, {
      deploymentId: deployment.id,
      // 启动动作占用最后预热根的键，避免整点启动与首个交易根撞键。
      key: { barOpenTime: warmed.last.time, seq: 0 },
      override: {
        coin: config.coin,
        leverage: config.leverage,
        maxOrderNotionalUsd: notional.orderNotional,
      },
      grantId,
      action: {
        kind: "set_leverage",
        coin: config.coin,
        leverage: config.leverage,
        isolated: true,
      },
    });
    if (outcome.status !== "applied") {
      await retireQuietly(live, deployment.id, grantId);
      return rejected(
        [
          {
            code: "set_leverage_failed",
            message:
              outcome.status === "rejected"
                ? outcome.reason
                : outcome.status === "denied"
                  ? outcome.reasons.join("; ")
                  : "Isolated leverage was not confirmed; try again later",
          },
        ],
        warnings,
      );
    }
  } catch {
    await retireQuietly(live, deployment.id, grantId);
    return rejected(
      [
        {
          code: "set_leverage_failed",
          message: "Isolated leverage was not confirmed; try again later",
        },
      ],
      warnings,
    );
  }
  try {
    deps.deployments.insert(deployment, {
      ...warmed.snapshot,
      live: {
        // 对账游标从启动时刻起：启动前该币上的历史成交 / 资金费不归本部署（SIGLA-2045）
        ledger: {
          ...emptyLiveLedger(config.initialCapital),
          fillCursor: { time: now, tids: [] },
          fundingCursor: now,
        },
        pending: null,
        ...(checked.masterAddress === null ? {} : { master: checked.masterAddress }),
      },
    });
  } catch {
    // 已设的逐仓杠杆不回滚; 还没有订单，下次启动会重新设置。
    await retireQuietly(live, deployment.id, grantId);
    return rejected(
      [{ code: "storage_failed", message: "The deployment could not be saved; try again" }],
      warnings,
    );
  }
  await reportDeployments(deps);
  return { ok: true, deployment, warnings };
}

/** 启动没成：把名册里这个部署（或还没绑部署的授权）作废；执行环境不可达只留痕，授权 10 分钟后自己作废。 */
async function retireQuietly(
  live: LiveDeploymentDeps,
  deploymentId: string,
  grantId: string,
): Promise<void> {
  try {
    await live.gateway.retireDeployment(live.owner, deploymentId, grantId);
  } catch {
    console.error(JSON.stringify({ event: "live_retire_failed", reason: "start_failed" }));
  }
}
