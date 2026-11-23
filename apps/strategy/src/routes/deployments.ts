import { Hono, type Context } from "hono";
import { HTTPException } from "hono/http-exception";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import {
  accountReadBusyErrorSchema,
  createDeploymentEndpoint,
  deploymentEquityEndpoint,
  deploymentEventsEndpoint,
  deploymentPerformanceEndpoint,
  getDeploymentEndpoint,
  listDeploymentsEndpoint,
  liveStartChecksEndpoint,
  muteDeploymentEndpoint,
  pauseDeploymentEndpoint,
  resumeDeploymentEndpoint,
  resumeDormantDeploymentsEndpoint,
  stopDeploymentEndpoint,
  switchDeploymentVersionEndpoint,
} from "@sigla/strategy/contract";
import {
  CreateDeploymentRequestSchema,
  DeploymentEventsQuerySchema,
  DeploymentListQuerySchema,
  LiveStartChecksQuerySchema,
  MAX_ACTIVE_DEPLOYMENTS,
  MuteDeploymentRequestSchema,
  ResumeDeploymentRequestSchema,
  StopDeploymentRequestSchema,
  SwitchDeploymentVersionRequestSchema,
  type BacktestError,
  type Deployment,
  type LivePositionDrift,
} from "@sigla/strategy/server";

import type { StrategyEnv } from "../app";
import { domainInput, HttpError, requireId } from "../http";
import { authed, ownerStub } from "./session";

// 模拟部署（spec §5，SIGLA-1877 / SIGLA-1879）：列表 / 启动 / 查询 / 权益曲线 / 事件 / 暂停 / 恢复 / 换版本 / 静音 / 停止。启动、恢复、
// 换版本时在沙箱里用归档里的历史 K 线预热（同步跑完再回），之后每根收盘由所有者 DO 的 alarm 推进，关掉 App 也照常运行。
// - 启动：版本 + 运行配置 + 可选模拟资金（缺省 10,000 USDC）+ 可选回撤上限（%）。每人最多 10 个活跃部署（运行中 + 暂停中）。
// - 预热时脚本出错 422 `SCRIPT_FAILED`，带出错位置供 AI 修改。
// - 停止：模拟按最近一根已收盘 15m 的收盘价加滑点平仓、挂单全撤；实盘二选一（请求体 `position`，缺省平仓）。已停止的原样返回。
// - 实盘的恢复、换版本只接受手机会话（spec §11.7），其他端 403 `PHONE_ONLY`；暂停、停止任何端都行。
// - 实盘有没清掉的仓位偏差时（spec §11.5，SIGLA-2048），直接恢复 409 `POSITION_DRIFT`，带「部署记录 vs 交易所实际」两边的仓位；
//   所有者二选一：请求体 `drift: "actual"` 按实际仓位继续，或者停止。
// - 事件翻页的 `kind` 逗号分隔多选（契约的查询串只收标量），这里拆成数组再交给 domain schema。
// - 实盘下单结果不明、还没查清时（SIGLA-2049），恢复 409 `OUTCOME_UNKNOWN`；分钟对账按 cloid 向 HL 查清后才能恢复。
// - 实盘委托不在有效状态（409 `DELEGATION_INACTIVE`）或离到期不到 24 小时（409 `DELEGATION_EXPIRING`）时不能恢复（SIGLA-2050）。

const NOT_FOUND = "DEPLOYMENT_NOT_FOUND";

const deploymentId = (id: string) => requireId(id, NOT_FOUND);

/** 预热时脚本出错或被沙箱掐掉：422 + 出错位置。 */
function scriptFailed(failure: BacktestError): never {
  throw new HttpError(422, "SCRIPT_FAILED", { detail: failure.message, failure });
}

/**
 * 生命周期操作的公共错误：不存在 404、已停止 409、归档没数据 422、实盘要在手机上做 403、下单结果还没查清 409、委托不在有效
 * 状态或快到期 409、Bot 的 kill switch 还拉着 409（SIGLA-2051）。
 */
function lifecycleError(
  error:
    | "deployment_not_found"
    | "deployment_stopped"
    | "version_not_found"
    | "no_market_data"
    | "phone_only"
    | "outcome_unknown"
    | "delegation_inactive"
    | "delegation_expiring"
    | "kill_switch",
): never {
  switch (error) {
    case "kill_switch":
      throw new HTTPException(409, {
        message: "KILL_SWITCH",
        cause: "bot trading is stopped (kill switch); turn it back on in Bot settings first",
      });
    case "delegation_inactive":
      throw new HTTPException(409, {
        message: "DELEGATION_INACTIVE",
        cause: "activate or renew bot trading on your phone first",
      });
    case "delegation_expiring":
      throw new HTTPException(409, {
        message: "DELEGATION_EXPIRING",
        cause: "bot trading ends within 24 hours; renew it on your phone first",
      });
    case "outcome_unknown":
      throw new HTTPException(409, {
        message: "OUTCOME_UNKNOWN",
        cause:
          "an order's outcome is still unknown; the deployment can resume once it has been reconciled with the exchange",
      });
    case "phone_only":
      throw new HTTPException(403, {
        message: "PHONE_ONLY",
        cause: "resume or switch the version of a live deployment on your phone",
      });
    case "deployment_not_found":
      throw new HTTPException(404, { message: NOT_FOUND });
    case "version_not_found":
      throw new HTTPException(404, { message: "VERSION_NOT_FOUND" });
    case "deployment_stopped":
      throw new HTTPException(409, { message: "DEPLOYMENT_STOPPED" });
    case "no_market_data":
      throw new HTTPException(422, {
        message: "NO_MARKET_DATA",
        cause: "the market archive has no candles for this coin and interval yet",
      });
  }
}

/** 实盘仓位偏差没清掉时恢复：409 + 两边的仓位，所有者二选一（按实际继续或停止，spec §11.5）。 */
function positionDrift(drift: LivePositionDrift): never {
  throw new HttpError(409, "POSITION_DRIFT", {
    detail:
      "the position on the exchange differs from the deployment's record; resume with the actual position or stop the deployment",
    recorded: drift.recorded,
    actual: drift.actual,
  });
}

function accountReadBusy(
  c: Context<StrategyEnv>,
  retryAfter: number,
  extra?: Readonly<Record<string, unknown>>,
): never {
  const { error, ...body } = accountReadBusyErrorSchema.parse({
    error: "ACCOUNT_READ_BUSY",
    retryAfter,
  });
  c.header("Retry-After", String(body.retryAfter));
  throw new HttpError(503, error, {
    ...body,
    detail: "Hyperliquid account reads are temporarily rate limited; try again later",
    ...extra,
  });
}

type LifecycleResult =
  | { readonly ok: true; readonly deployment: Deployment }
  | { readonly ok: false; readonly error: "script_failed"; readonly failure: BacktestError }
  | LivePositionDrift
  | { readonly ok: false; readonly error: Parameters<typeof lifecycleError>[0] };

/** 生命周期操作的回应：成功回部署，脚本出错 422 带位置，仓位偏差 409 带两边仓位，其余按 `lifecycleError`。 */
function respond(result: LifecycleResult): { readonly deployment: Deployment } {
  if (result.ok) return { deployment: result.deployment };
  if (result.error === "script_failed") return scriptFailed(result.failure);
  if (result.error === "position_drift") return positionDrift(result);
  return lifecycleError(result.error);
}

export const deploymentRoutes = new Hono<StrategyEnv>();

// 部署列表（SIGLA-1976）：新启动的在前，每项带按最近收盘价的账户；`status=active|stopped` 筛，游标翻页。
mountEndpoint(
  deploymentRoutes,
  listDeploymentsEndpoint,
  async (input, c) => {
    const page = await ownerStub(c).listDeployments(
      domainInput(DeploymentListQuerySchema, input, "query"),
    );
    return { deployments: page.items, nextBefore: page.nextBefore };
  },
  authed,
);

mountEndpoint(
  deploymentRoutes,
  createDeploymentEndpoint,
  async (input, c) => {
    const request = domainInput(CreateDeploymentRequestSchema, input);
    if (request.mode === "live") {
      const result = await ownerStub(c).startLiveDeployment(request, c.get("sessionClient"));
      if (result.ok) return { deployment: result.deployment, warnings: result.warnings };
      if (result.error === "script_not_found") {
        throw new HTTPException(404, { message: "SCRIPT_NOT_FOUND" });
      }
      const extra = {
        reasons: result.reasons,
        warnings: result.warnings,
      };
      const retryAfter = result.reasons[0]?.retryAfter;
      if (
        result.error === "account_unavailable" &&
        retryAfter !== undefined &&
        result.reasons.every((reason) => reason.retryAfter !== undefined)
      )
        return accountReadBusy(c, retryAfter, extra);
      throw new HttpError(result.error === "phone_only" ? 403 : 422, result.error, extra);
    }
    const result = await ownerStub(c).startDeployment(request);
    if (result.ok) return { deployment: result.deployment };
    switch (result.error) {
      case "script_not_found":
        throw new HTTPException(404, { message: "SCRIPT_NOT_FOUND" });
      case "version_not_found":
        throw new HTTPException(404, { message: "VERSION_NOT_FOUND" });
      case "run_config_not_found":
        throw new HTTPException(404, { message: "RUN_CONFIG_NOT_FOUND" });
      case "no_market_data":
        if (result.detail !== undefined)
          throw new HttpError(422, "NO_MARKET_DATA", {
            detail: result.detail,
            ...(result.archiveStale === true ? { archiveStale: true } : {}),
          });
        return lifecycleError(result.error);
      case "unknown_market":
        throw new HttpError(422, "UNKNOWN_MARKET", {
          detail: `Observation coin ${result.coin} is not in the market archive`,
        });
      case "leverage_exceeds_market":
        throw new HTTPException(422, { message: "LEVERAGE_EXCEEDS_MARKET" });
      case "quota_exceeded":
        throw new HttpError(409, "DEPLOYMENT_QUOTA_EXCEEDED", {
          detail: `at most ${MAX_ACTIVE_DEPLOYMENTS} running or paused deployments; stop one to start another`,
        });
      case "script_failed":
        return scriptFailed(result.failure);
    }
  },
  authed,
);

// 开实盘流程的检查步（SIGLA-2053，spec §11.1 / §11.2）：照抄一个模拟部署（`fromDeploymentId`）或版本 + 运行配置，逐条返回
// 通过 / 不通过 / 警告与数字，判定与启动共用。实盘开关关着 403 `LIVE_DISABLED`；来源找不到 404，不是模拟部署 409。
mountEndpoint(
  deploymentRoutes,
  liveStartChecksEndpoint,
  async (input, c) => {
    const result = await ownerStub(c).liveStartReport(
      domainInput(LiveStartChecksQuerySchema, input, "query"),
    );
    if (result.ok) return result.report;
    switch (result.error) {
      case "script_not_found":
        throw new HTTPException(404, { message: "SCRIPT_NOT_FOUND" });
      case "live_disabled":
        throw new HttpError(403, "LIVE_DISABLED", { detail: "live trading is not open yet" });
      case "deployment_not_found":
      case "version_not_found":
        return lifecycleError(result.error);
      case "run_config_not_found":
        throw new HTTPException(404, { message: "RUN_CONFIG_NOT_FOUND" });
      case "source_not_paper":
        throw new HttpError(409, "SOURCE_NOT_PAPER", {
          detail: "only a paper deployment can prefill a live deployment",
        });
    }
  },
  authed,
);

// 所有者回来后一键恢复因休眠暂停的部署（不和 `/deployments/:deploymentId` 共用前缀，免得被当成部署 id）。
mountEndpoint(
  deploymentRoutes,
  resumeDormantDeploymentsEndpoint,
  async (_input, c) => ownerStub(c).resumeDormantDeployments(),
  authed,
);

mountEndpoint(
  deploymentRoutes,
  getDeploymentEndpoint,
  async ({ deploymentId: id }, c) => {
    const view = await ownerStub(c).deploymentView(deploymentId(id));
    if (view === null) throw new HTTPException(404, { message: NOT_FOUND });
    return view;
  },
  authed,
);

mountEndpoint(
  deploymentRoutes,
  deploymentEquityEndpoint,
  async ({ deploymentId: id }, c) => {
    const equityCurve = await ownerStub(c).deploymentEquity(deploymentId(id));
    if (equityCurve === null) throw new HTTPException(404, { message: NOT_FOUND });
    return { equityCurve };
  },
  authed,
);

// 运行表现（SIGLA-2186）：统计指标（同回测报告口径，不满 30 天年化类为 null）、每笔净盈亏分桶、最近 30 个 UTC 日的每日盈亏。
mountEndpoint(
  deploymentRoutes,
  deploymentPerformanceEndpoint,
  async ({ deploymentId: id }, c) => {
    const performance = await ownerStub(c).deploymentPerformance(deploymentId(id));
    if (performance === null) throw new HTTPException(404, { message: NOT_FOUND });
    return { performance };
  },
  authed,
);

// 事件翻页（SIGLA-1976）：新的在前，每条带编号 `seq`；`kind` 逗号分隔多选（`fill,trade` = 成交记录）。
mountEndpoint(
  deploymentRoutes,
  deploymentEventsEndpoint,
  async ({ deploymentId: id, kind, ...query }, c) => {
    const target = deploymentId(id);
    const parsed = domainInput(
      DeploymentEventsQuerySchema,
      { ...query, ...(kind === undefined ? {} : { kind: kind.split(",") }) },
      "query",
    );
    const page = await ownerStub(c).deploymentEvents(target, parsed);
    if (page === null) throw new HTTPException(404, { message: NOT_FOUND });
    return { events: page.items, nextBefore: page.nextBefore };
  },
  authed,
);

mountEndpoint(
  deploymentRoutes,
  pauseDeploymentEndpoint,
  async ({ deploymentId: id }, c) => respond(await ownerStub(c).pauseDeployment(deploymentId(id))),
  authed,
);

mountEndpoint(
  deploymentRoutes,
  resumeDeploymentEndpoint,
  async ({ deploymentId: id, ...body }, c) => {
    const target = deploymentId(id);
    const { drift } = domainInput(ResumeDeploymentRequestSchema, body);
    const result = await ownerStub(c).resumeDeployment(target, c.get("sessionClient"), drift);
    if (!result.ok && result.error === "account_read_busy")
      return accountReadBusy(c, result.retryAfter);
    return respond(result);
  },
  authed,
);

mountEndpoint(
  deploymentRoutes,
  switchDeploymentVersionEndpoint,
  async ({ deploymentId: id, ...body }, c) => {
    const target = deploymentId(id);
    const { versionId } = domainInput(SwitchDeploymentVersionRequestSchema, body);
    return respond(
      await ownerStub(c).switchDeploymentVersion(target, versionId, c.get("sessionClient")),
    );
  },
  authed,
);

mountEndpoint(
  deploymentRoutes,
  muteDeploymentEndpoint,
  async ({ deploymentId: id, ...body }, c) => {
    const target = deploymentId(id);
    const { muted } = domainInput(MuteDeploymentRequestSchema, body);
    return respond(await ownerStub(c).muteDeployment(target, muted));
  },
  authed,
);

mountEndpoint(
  deploymentRoutes,
  stopDeploymentEndpoint,
  async ({ deploymentId: id, ...body }, c) => {
    const target = deploymentId(id);
    const { position } = domainInput(StopDeploymentRequestSchema, body);
    const result = await ownerStub(c).stopDeployment(target, position);
    if (result.ok) return { deployment: result.deployment };
    switch (result.error) {
      case "account_read_busy":
        return accountReadBusy(c, result.retryAfter);
      case "deployment_not_found":
        throw new HTTPException(404, { message: NOT_FOUND });
      case "no_price":
        throw new HttpError(503, "NO_PRICE", {
          detail: "no recent 15m candle in the market archive to close the position at",
        });
      case "close_failed":
        throw new HttpError(409, "CLOSE_FAILED", {
          detail:
            "the market close was not fully filled; the deployment keeps running and its exit orders stay on the exchange",
        });
      case "cancel_failed":
        throw new HttpError(409, "CANCEL_FAILED", {
          detail: "unfilled entry orders could not be canceled; the deployment keeps running",
        });
    }
  },
  authed,
);
