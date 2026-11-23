import { bucketStart } from "../../domain/archive/aggregation";
import { MAX_ACTIVE_DEPLOYMENTS } from "../../domain/deployment/lifecycle";
import { isArchiveCloseStale, nextRunAfter } from "../../domain/deployment/schedule";
import type { Deployment } from "../../domain/entities/deployment";
import { USER_PROVENANCE, type Provenance } from "../../domain/entities/strategy";
import { DEFAULT_INITIAL_CAPITAL } from "../../domain/value-objects/runConfig";
import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import { ENGINE_VERSION } from "../../domain/value-objects/versions";
import {
  unknownObservationMarket,
  type UnknownObservationMarket,
} from "../archive/candleObservations";
import type { StartDeploymentRequest } from "../requests";
import type { ScriptNotFound } from "../strategyScripts";
import { MARKET_DATA_STALE } from "./archiveFreshness";
import { reportDeployments, warmUp, type DeploymentDeps, type ScriptFailed } from "./deps";

export type StartDeploymentResult =
  | { readonly ok: true; readonly deployment: Deployment }
  | ScriptNotFound
  | {
      readonly ok: false;
      readonly error:
        "version_not_found" | "run_config_not_found" | "leverage_exceeds_market" | "quota_exceeded";
    }
  | ScriptFailed
  | {
      readonly ok: false;
      readonly error: "no_market_data";
      readonly detail?: string;
      /** 归档落后（SIG-220）：壳据此说「行情落后，稍后再试」，而不是「没有行情」。 */
      readonly archiveStale?: true;
    }
  | UnknownObservationMarket;

/**
 * 启动（spec §5）：每人最多 10 个活跃部署 → 取版本与运行配置（拍快照，模拟资金覆盖初始资金）→ 用归档里启动前已收盘的 K 线
 * （最多 MAX_BARS_BACK 根）在沙箱里预热：指标与 `state` 走一遍、不交易 → 落库，等下一根收盘。`provenance` = 谁发起的
 *（SIGLA-2187）：缺省是策略页上的所有者自己，Bot 确认卡发起的由编写入口传 Bot 出处。
 */
export async function startDeployment(
  deps: DeploymentDeps,
  request: StartDeploymentRequest,
  provenance: Provenance | null = USER_PROVENANCE,
): Promise<StartDeploymentResult> {
  const version = deps.repository.getVersion(request.versionId);
  if (version !== null && deps.repository.getScript(version.scriptId) === null) {
    return { ok: false, error: "script_not_found" };
  }
  if (deps.deployments.listActive().length >= MAX_ACTIVE_DEPLOYMENTS) {
    return { ok: false, error: "quota_exceeded" };
  }
  if (version === null) return { ok: false, error: "version_not_found" };
  const runConfig = deps.repository.getRunConfig(request.runConfigId);
  if (runConfig === null || runConfig.scriptId !== version.scriptId) {
    return { ok: false, error: "run_config_not_found" };
  }
  const config = {
    ...runConfig.config,
    initialCapital: request.capital ?? DEFAULT_INITIAL_CAPITAL,
  };
  const market = await deps.archive.market(config.coin);
  if (market === null) return { ok: false, error: "no_market_data" };
  const unknown = await unknownObservationMarket(deps.archive, version.compiled, config.coin);
  if (unknown !== null) return unknown;
  if (config.leverage > market.value.maxLeverage) {
    return { ok: false, error: "leverage_exceeds_market" };
  }
  const now = deps.now();
  const warmed = await warmUp(deps, version.id, config, bucketStart(now, config.interval));
  if (!warmed.ok) return warmed;
  if (isArchiveCloseStale(warmed.last.time + TIMEFRAME_MS[config.interval], now, config.interval)) {
    return {
      ok: false,
      error: MARKET_DATA_STALE.code,
      detail: MARKET_DATA_STALE.message,
      archiveStale: true,
    };
  }

  const deployment: Deployment = {
    id: deps.newId(),
    mode: "paper",
    scriptId: version.scriptId,
    versionId: version.id,
    runConfigId: runConfig.id,
    config,
    status: "running",
    pauseReason: null,
    stopReason: null,
    startedAt: now,
    stoppedAt: null,
    cursor: warmed.last.time,
    lastClose: warmed.last.close,
    nextRunAt: nextRunAfter(warmed.last.time, config.interval),
    maxDrawdownPct: request.maxDrawdownPct ?? null,
    peakEquity: config.initialCapital,
    consecutiveErrors: 0,
    muted: false,
    engineVersion: ENGINE_VERSION,
    provenance,
  };
  deps.deployments.insert(deployment, warmed.snapshot);
  await reportDeployments(deps);
  return { ok: true, deployment };
}
