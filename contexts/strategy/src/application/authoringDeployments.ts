import type { BacktestSample } from "../domain/calculators/liveStartInputs";
import { MAX_ACTIVE_DEPLOYMENTS } from "../domain/deployment/lifecycle";
import {
  deploymentAccount,
  type Deployment,
  type DeploymentAccount,
} from "../domain/entities/deployment";
import {
  botProvenance,
  summarizeVersion,
  type Provenance,
  type StrategyScript,
  type StrategyVersionSummary,
} from "../domain/entities/strategy";
import type { RunConfig } from "../domain/value-objects/runConfig";
import {
  unknownObservationMarket,
  type UnknownObservationMarket,
} from "./archive/candleObservations";
import { findOrCreateRunConfig } from "./authoring";
import { archiveStartProblem } from "./deployment/archiveFreshness";
import type { DeploymentBarSources } from "./deployment/bars";
import type { ScriptFailed } from "./deployment/deps";
import type { StrategySessionClient } from "./deployment/live/liveTrading";
import {
  LIVE_DISABLED,
  liveQuotaReasons,
  liveStartChecks,
  rejectLiveStart,
  type LiveStartRejection,
  type LiveStartWarning,
  type StartLiveDeploymentResult,
} from "./deployment/startLive";
import type { DeploymentDeps, StartDeploymentResult } from "./deployments";
import type {
  ScriptDeploymentRequest,
  StartDeploymentRequest,
  StartLiveDeploymentRequest,
} from "./requests";
import type { PaperDeploymentRequest } from "./strategyRpc";
import type { ScriptNotFound } from "./strategyScripts";

// 编写入口的部署用例：模拟（SIGLA-1880，ADR-0231）与实盘（SIGLA-2056，见文件末段）。模拟：AI 经 Bot 启动 / 暂停 / 停止 / 换版本。Bot 先读这里的检查与预览建确认卡
// （不写任何东西），用户批准后再执行；执行仍走所有者 DO 的部署队列，规则与 HTTP 入口相同。暂停 / 停止 / 换版本直接用
// `DeploymentRunner`，这里只补「运行配置给内容」的启动与给确认卡的快照。

export type CheckScriptDeploymentResult =
  | {
      readonly ok: true;
      readonly script: StrategyScript;
      readonly version: StrategyVersionSummary;
      /** 补全默认值后的运行配置（初始资金 = 模拟资金）。 */
      readonly config: RunConfig;
    }
  | {
      readonly ok: false;
      readonly error:
        "version_not_found" | "unknown_market" | "leverage_exceeds_market" | "quota_exceeded";
    }
  | (UnknownObservationMarket & { readonly archiveUnavailable?: true });

/**
 * 检查来源：活跃部署没满、版本存在、币在归档里、杠杆不超过该币上限。
 */
async function checkScriptDeploymentSource(
  deps: Pick<DeploymentDeps, "repository" | "deployments" | "archive">,
  request: ScriptDeploymentRequest,
): Promise<CheckScriptDeploymentResult> {
  const version = deps.repository.getVersion(request.versionId);
  const script = version === null ? null : deps.repository.getScript(version.scriptId);
  if (version !== null && script === null) return { ok: false, error: "version_not_found" };
  if (deps.deployments.listActive().length >= MAX_ACTIVE_DEPLOYMENTS) {
    return { ok: false, error: "quota_exceeded" };
  }
  if (version === null || script === null) return { ok: false, error: "version_not_found" };
  const market = await deps.archive.market(request.config.coin);
  if (market === null) return { ok: false, error: "unknown_market" };
  const unknown = await unknownObservationMarket(
    deps.archive,
    version.compiled,
    request.config.coin,
  );
  if (unknown !== null) return unknown;
  if (request.config.leverage > market.value.maxLeverage) {
    return { ok: false, error: "leverage_exceeds_market" };
  }
  return { ok: true, script, version: summarizeVersion(version), config: request.config };
}

/** 确认卡的只读检查，执行时由预热所得的 K 线复核新鲜度。 */
export async function checkScriptDeployment(
  deps: Pick<DeploymentDeps, "repository" | "deployments"> & DeploymentBarSources,
  request: ScriptDeploymentRequest,
): Promise<CheckScriptDeploymentResult> {
  const checked = await checkScriptDeploymentSource(deps, request);
  if (!checked.ok) return checked;
  const archiveProblem = await archiveStartProblem(deps, checked.config, deps.now());
  // 保留旧版 Bot 认识的 unknown_market 与 coin，可选字段供新版工具分辨归档不可用。
  return archiveProblem === null
    ? checked
    : { ok: false, error: "unknown_market", coin: checked.config.coin, archiveUnavailable: true };
}

export type StartScriptDeploymentResult =
  | { readonly ok: true; readonly deployment: Deployment }
  | {
      readonly ok: false;
      readonly error:
        | "version_not_found"
        | "unknown_market"
        | "leverage_exceeds_market"
        | "quota_exceeded"
        /** 币在归档里，但还没有可预热的 K 线。 */
        | "no_market_data";
    }
  | ScriptFailed
  | UnknownObservationMarket;

/**
 * 启动：先检查（市场不对不落运行配置）→ 同一个脚本下按内容找现成的运行配置、没有才新建 → 走排队的启动（模拟资金 = 配置里的
 * 初始资金）。找配置与建配置在同一段同步代码里，DO 输入闸保证同一所有者不会并发建出两份。请求带了 Bot 信息就记 Bot 出处
 *（SIGLA-2187），没带记 null。
 */
export async function startScriptDeployment(
  deps: DeploymentDeps,
  start: (
    request: StartDeploymentRequest,
    provenance: Provenance | null,
  ) => Promise<StartDeploymentResult>,
  request: ScriptDeploymentRequest,
): Promise<StartScriptDeploymentResult> {
  const checked = await checkScriptDeploymentSource(deps, request);
  if (!checked.ok) return checked;
  const runConfig = findOrCreateRunConfig(deps, checked.script.id, checked.config);
  if (runConfig === null) return { ok: false, error: "version_not_found" };
  const result = await start(
    {
      versionId: checked.version.id,
      runConfigId: runConfig.id,
      capital: checked.config.initialCapital,
      ...(request.maxDrawdownPct === undefined ? {} : { maxDrawdownPct: request.maxDrawdownPct }),
    },
    botProvenance(request.bot),
  );
  if (result.ok || result.error === "script_failed") return result;
  if ("coin" in result) return result;
  // 配置刚找到或刚建好：启动说找不到它只能是存储坏了。
  if (result.error === "run_config_not_found") throw new Error("run config vanished");
  if (result.error === "script_not_found") return { ok: false, error: "version_not_found" };
  return { ok: false, error: result.error };
}

export interface DeploymentPreview {
  readonly deployment: Deployment;
  readonly script: StrategyScript;
  /** 部署在跑的版本。 */
  readonly version: StrategyVersionSummary;
  /** 换版本的目标（请求里给了版本才有）。 */
  readonly targetVersion: StrategyVersionSummary | null;
  /** 按最近收盘价算的账户（权益 = 现金 + 未实现盈亏）。 */
  readonly account: DeploymentAccount;
}

export type DeploymentPreviewResult =
  | { readonly ok: true; readonly preview: DeploymentPreview }
  | { readonly ok: false; readonly error: "deployment_not_found" | "version_not_found" };

/**
 * 一个部署的快照（暂停 / 停止 / 换版本的确认卡用）：给了 `versionId` 时一并校验它是这个部署的脚本的版本。不判状态——已停止
 * 的也照回，由调用方决定还能不能做。只认 `mode` 这一种部署（模拟与实盘的入口互相碰不到，SIGLA-2056）。
 */
export function deploymentPreview(
  deps: Pick<DeploymentDeps, "repository" | "deployments">,
  request: PaperDeploymentRequest,
  mode: Deployment["mode"] = "paper",
): DeploymentPreviewResult {
  const deployment = deps.deployments.get(request.deploymentId);
  const snapshot = deps.deployments.snapshot(request.deploymentId);
  const script = deployment === null ? null : deps.repository.getScript(deployment.scriptId);
  const version = deployment === null ? null : deps.repository.getVersion(deployment.versionId);
  if (
    deployment === null ||
    deployment.mode !== mode ||
    snapshot === null ||
    script === null ||
    version === null
  ) {
    return { ok: false, error: "deployment_not_found" };
  }
  let targetVersion: StrategyVersionSummary | null = null;
  if (request.versionId !== undefined) {
    const target = deps.repository.getVersion(request.versionId);
    if (target === null || target.scriptId !== deployment.scriptId) {
      return { ok: false, error: "version_not_found" };
    }
    targetVersion = summarizeVersion(target);
  }
  return {
    ok: true,
    preview: {
      deployment,
      script,
      version: summarizeVersion(version),
      targetVersion,
      account: deploymentAccount(snapshot.ledger, deployment.lastClose),
    },
  };
}

// —— 实盘（SIGLA-2056，spec §11.7）：Bot 建确认卡前先检查（不写任何东西），用户在手机上批准后再启动；暂停、停止直接用
// `DeploymentRunner`。运行配置给内容（同模拟，按内容复用），实盘资金 = 配置里的初始资金。规则与 HTTP 入口
// （`startLiveDeployment`）相同，启动时会再判一遍。——

export type CheckScriptLiveDeploymentResult =
  | {
      readonly ok: true;
      readonly script: StrategyScript;
      readonly version: StrategyVersionSummary;
      /** 补全默认值后的运行配置（初始资金 = 实盘资金）。 */
      readonly config: RunConfig;
      /** 回撤上限（%）：不给按 30%。 */
      readonly maxDrawdownPct: string;
      readonly warnings: readonly LiveStartWarning[];
      /** 所用回测的样本量与「样本偏少」标记（SIGLA-2271）：偏少只提示，Bot 的开实盘确认卡带上同一提示。 */
      readonly backtestSample: BacktestSample | null;
    }
  | LiveStartRejection;

/**
 * 启动前检查（建确认卡前）：实盘开着、活跃部署没满、版本存在，再走启动的全部检查（回撤上限、同币同周期回测过、这个币上没有
 * 别的实盘部署、市场与杠杆、Bot 风控与 HL 账户预检）。只读，不判「只认手机」（建卡不限端，批准才限）。
 */
export async function checkScriptLiveDeployment(
  deps: DeploymentDeps,
  request: ScriptDeploymentRequest,
  starting?: "check",
): Promise<CheckScriptLiveDeploymentResult> {
  const version = deps.repository.getVersion(request.versionId);
  const script = version === null ? null : deps.repository.getScript(version.scriptId);
  if (version !== null && script === null) return liveVersionNotFound();
  const live = deps.live;
  if (live?.enabled !== true) return rejectLiveStart([LIVE_DISABLED]);
  const reasons = liveQuotaReasons(deps);
  if (version === null || script === null)
    return rejectLiveStart([
      ...reasons,
      { code: "version_not_found", message: "Strategy version not found" },
    ]);
  const checked = await liveStartChecks(deps, live, {
    versionId: version.id,
    config: request.config,
    maxDrawdownPct: request.maxDrawdownPct,
    ...(starting === undefined ? {} : { starting }),
  });
  reasons.push(...checked.reasons);
  if (reasons.length > 0) return rejectLiveStart(reasons, checked.warnings);
  return {
    ok: true,
    script,
    version: summarizeVersion(version),
    config: request.config,
    maxDrawdownPct: checked.maxDrawdownPct,
    warnings: checked.warnings,
    backtestSample: checked.backtestSample,
  };
}

/** 谁批准开实盘：手机会话本身，或手机上批过的开实盘授权（Bot 确认卡路径，SIG-90；授权由交易执行环境在绑部署时核对）。 */
export type LiveStartApproval =
  | { readonly via: "session"; readonly client: StrategySessionClient }
  | { readonly via: "grant"; readonly grantId: string };

/**
 * 启动（手机上批准之后）：会话路径不是手机直接拒；授权路径的批准已由执行环境结算（只认手机），这里不再看端。不落运行配置；检查过了
 * 再按内容找现成的运行配置、没有才新建，走排队的实盘启动（会再判一遍）。
 */
export async function startScriptLiveDeployment(
  deps: DeploymentDeps,
  start: (
    request: StartLiveDeploymentRequest,
    client: StrategySessionClient,
    provenance: Provenance | null,
  ) => Promise<StartLiveDeploymentResult | ScriptNotFound>,
  request: ScriptDeploymentRequest,
  approval: LiveStartApproval,
): Promise<StartLiveDeploymentResult> {
  // 同一份授权已开过部署（bot 批准事件重投 / 对账重放，SIG-47）：直接回那个部署，不再开第二个、也不因授权已用判失败
  if (approval.via === "grant") {
    const existing = await deploymentOfGrant(deps, approval.grantId);
    if (existing !== null) {
      return deps.repository.getScript(existing.scriptId) === null
        ? liveVersionNotFound()
        : { ok: true, deployment: existing, warnings: [] };
    }
  }
  const client: StrategySessionClient = approval.via === "grant" ? "mobile" : approval.client;
  if (client !== "mobile")
    return rejectLiveStart([
      { code: "phone_only", message: "Start live deployments on your phone" },
    ]);
  const checked = await checkScriptLiveDeployment(deps, request, "check");
  if (!checked.ok) return checked;
  const runConfig = findOrCreateRunConfig(deps, checked.script.id, checked.config);
  if (runConfig === null) return liveVersionNotFound();
  const result = await start(
    {
      mode: "live",
      versionId: checked.version.id,
      runConfigId: runConfig.id,
      capital: checked.config.initialCapital,
      maxDrawdownPct: checked.maxDrawdownPct,
      ...(approval.via === "grant" ? { grantId: approval.grantId } : {}),
    },
    client,
    botProvenance(request.bot),
  );
  return !result.ok && result.error === "script_not_found" ? liveVersionNotFound() : result;
}

function liveVersionNotFound(): LiveStartRejection {
  return rejectLiveStart([{ code: "version_not_found", message: "Strategy version not found" }]);
}

/** 授权已绑、且在本所有者名下的实盘部署；没有 / 执行环境不可达为 null（不可达时照常走启动，名册闸会拒重复绑定）。 */
async function deploymentOfGrant(
  deps: DeploymentDeps,
  grantId: string,
): Promise<Deployment | null> {
  const live = deps.live;
  if (live === undefined) return null;
  let deploymentId: string | null;
  try {
    deploymentId = await live.gateway.deploymentOfGrant(live.owner, grantId);
  } catch {
    console.error(JSON.stringify({ event: "live_grant_lookup_failed" }));
    return null;
  }
  if (deploymentId === null) return null;
  const deployment = deps.deployments.get(deploymentId);
  return deployment?.mode === "live" ? deployment : null;
}
