import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { STRATEGY_API_BASE } from "./base";
import {
  EXAMPLE_DEPLOYMENT,
  EXAMPLE_DEPLOYMENT_LIST_ITEM,
  EXAMPLE_DEPLOYMENT_PERFORMANCE,
  EXAMPLE_DEPLOYMENT_VIEW,
  EXAMPLE_LIVE_START_REPORT,
  EXAMPLE_RESUME_DORMANT_RESULT,
  EXAMPLE_SEQUENCED_DEPLOYMENT_EVENT,
} from "./deploymentExamples";
import {
  deploymentListItemSchema,
  deploymentPerformanceSchema,
  deploymentSchema,
  deploymentViewSchema,
  equityPointSchema,
  liveStartReportSchema,
  liveStartWarningSchema,
  resumeDormantResultSchema,
  sequencedDeploymentEventSchema,
} from "./views";

/**
 * 模拟 / 实盘部署（spec §5 / §11，SIGLA-1877 / SIGLA-2056），挂在 `/v1`。启动、恢复、换版本在沙箱里用归档里的历史 K 线预热，同步跑完再回。
 * 生命周期操作的错误：不存在 404、已停止 409、归档没数据 422、实盘的恢复 / 换版本只认手机 403 `PHONE_ONLY`、预热时脚本出错 422
 * `SCRIPT_FAILED`（带 `failure`）、实盘仓位偏差 409 `POSITION_DRIFT`（带 `recorded` / `actual`）、下单结果不明 / 委托不在有效状态 /
 * kill switch 还拉着 409。入参只描述形状，业务规则由 domain 的请求 schema 判。
 */

const EXAMPLE_DEPLOYMENT_ID = "3c9d1e2f-4a5b-4c6d-8e7f-0a1b2c3d4e5f";
const EXAMPLE_VERSION_ID = "2c3d4e5f-6071-4829-8b1c-2d3e4f5a6b7c";
const EXAMPLE_RUN_CONFIG_ID = "5e6f7081-92a3-4b4c-8d5e-6f708192a3b4";

const pathId = z.string().min(1).max(64);
const limit = z.exactOptional(z.coerce.number());
const deploymentPath = `${STRATEGY_API_BASE}/deployments/:deploymentId` as const;
const deploymentBody = z.object({ deployment: deploymentSchema });
const DEPLOYMENT_EXAMPLE = { deployment: EXAMPLE_DEPLOYMENT };

/** 生命周期操作（暂停 / 恢复 / 换版本 / 静音）共用的错误码。 */
const LIFECYCLE_ERRORS = [
  "DEPLOYMENT_NOT_FOUND",
  "DEPLOYMENT_STOPPED",
  "VERSION_NOT_FOUND",
  "NO_MARKET_DATA",
  "PHONE_ONLY",
  "OUTCOME_UNKNOWN",
  "DELEGATION_INACTIVE",
  "DELEGATION_EXPIRING",
  "KILL_SWITCH",
  "SCRIPT_FAILED",
  "POSITION_DRIFT",
] as const;

/** 新启动的在前，每项带按最近收盘价的账户；`status=active|stopped` 筛。 */
export const listDeploymentsEndpoint = defineEndpoint({
  method: "GET",
  path: `${STRATEGY_API_BASE}/deployments`,
  request: z.strictObject({
    limit,
    before: z.exactOptional(z.string()),
    status: z.exactOptional(z.string()),
  }),
  response: z.object({
    deployments: z.array(deploymentListItemSchema),
    nextBefore: z.string().nullable(),
  }),
  errors: [],
  examples: [
    {
      name: "active",
      request: { status: "active" },
      response: { deployments: [EXAMPLE_DEPLOYMENT_LIST_ITEM], nextBefore: null },
    },
  ],
});

/**
 * 启动：模拟（`mode` 缺省或 `paper`）= 版本 + 运行配置 + 可选资金 / 回撤上限；实盘（`mode: "live"`，只在手机上）= 照抄一个模拟部署
 *（`fromDeploymentId`）或版本 + 运行配置。实盘预检不过 422 / 非手机 403，错误体是 `{ error, reasons, warnings }`（`error` = 第一条
 * 原因的小写码）；成功的实盘带 `warnings`。
 */
export const createDeploymentEndpoint = defineEndpoint({
  method: "POST",
  path: `${STRATEGY_API_BASE}/deployments`,
  request: z.strictObject({
    mode: z.exactOptional(z.string()),
    versionId: z.exactOptional(z.string()),
    runConfigId: z.exactOptional(z.string()),
    fromDeploymentId: z.exactOptional(z.string()),
    capital: z.exactOptional(z.string()),
    maxDrawdownPct: z.exactOptional(z.string().nullable()),
  }),
  response: z.object({
    deployment: deploymentSchema,
    warnings: z.exactOptional(z.array(liveStartWarningSchema)),
  }),
  status: 201,
  errors: [
    "SCRIPT_NOT_FOUND",
    "VERSION_NOT_FOUND",
    "RUN_CONFIG_NOT_FOUND",
    "NO_MARKET_DATA",
    "UNKNOWN_MARKET",
    "LEVERAGE_EXCEEDS_MARKET",
    "DEPLOYMENT_QUOTA_EXCEEDED",
    "SCRIPT_FAILED",
    "ACCOUNT_READ_BUSY",
  ],
  examples: [
    {
      name: "paper",
      request: { versionId: EXAMPLE_VERSION_ID, runConfigId: EXAMPLE_RUN_CONFIG_ID },
      response: DEPLOYMENT_EXAMPLE,
    },
    {
      name: "live from a paper deployment",
      request: { mode: "live", fromDeploymentId: EXAMPLE_DEPLOYMENT_ID, capital: "500" },
      response: { ...DEPLOYMENT_EXAMPLE, warnings: [] },
    },
  ],
});

/** 开实盘的检查步（SIGLA-2053）：`fromDeploymentId`，或 `versionId` + `runConfigId`。 */
export const liveStartChecksEndpoint = defineEndpoint({
  method: "GET",
  path: `${STRATEGY_API_BASE}/live-start-checks`,
  request: z.strictObject({
    fromDeploymentId: z.exactOptional(z.string()),
    versionId: z.exactOptional(z.string()),
    runConfigId: z.exactOptional(z.string()),
  }),
  response: liveStartReportSchema,
  errors: [
    "LIVE_DISABLED",
    "DEPLOYMENT_NOT_FOUND",
    "SCRIPT_NOT_FOUND",
    "VERSION_NOT_FOUND",
    "RUN_CONFIG_NOT_FOUND",
    "SOURCE_NOT_PAPER",
  ],
  examples: [
    {
      name: "from paper",
      request: { fromDeploymentId: EXAMPLE_DEPLOYMENT_ID },
      response: EXAMPLE_LIVE_START_REPORT,
    },
    {
      name: "market archive delayed",
      request: { versionId: EXAMPLE_VERSION_ID, runConfigId: EXAMPLE_RUN_CONFIG_ID },
      response: {
        ...EXAMPLE_LIVE_START_REPORT,
        blocked: true,
        problems: [
          {
            code: "no_market_data",
            message: "Market data is behind. Try again in a moment.",
            archiveStale: true,
          },
        ],
      },
    },
    {
      name: "account read throttled",
      request: { fromDeploymentId: EXAMPLE_DEPLOYMENT_ID },
      response: {
        ...EXAMPLE_LIVE_START_REPORT,
        blocked: true,
        problems: [
          {
            code: "account_unavailable",
            message: "The master account read is temporarily rate limited; try again later",
            retryAfter: 30,
          },
        ],
        facts: { ...EXAMPLE_LIVE_START_REPORT.facts, account: null },
      },
    },
  ],
});

/** 所有者回来后一键恢复因休眠暂停的部署。 */
export const resumeDormantDeploymentsEndpoint = defineEndpoint({
  method: "POST",
  path: `${STRATEGY_API_BASE}/dormant-deployments/resume`,
  request: z.strictObject({}),
  response: resumeDormantResultSchema,
  errors: [],
  examples: [{ name: "nothing dormant", request: {}, response: EXAMPLE_RESUME_DORMANT_RESULT }],
});

/** 停止的部署仍显示脚本名称和版本号，包含策略已软删的部署。 */
export const getDeploymentEndpoint = defineEndpoint({
  method: "GET",
  path: deploymentPath,
  request: z.strictObject({ deploymentId: pathId }),
  response: deploymentViewSchema,
  errors: ["DEPLOYMENT_NOT_FOUND"],
  examples: [
    {
      name: "view",
      request: { deploymentId: EXAMPLE_DEPLOYMENT_ID },
      response: EXAMPLE_DEPLOYMENT_VIEW,
    },
  ],
});

export const deploymentEquityEndpoint = defineEndpoint({
  method: "GET",
  path: `${deploymentPath}/equity`,
  request: z.strictObject({ deploymentId: pathId }),
  response: z.object({ equityCurve: z.array(equityPointSchema) }),
  errors: ["DEPLOYMENT_NOT_FOUND"],
  examples: [
    {
      name: "curve",
      request: { deploymentId: EXAMPLE_DEPLOYMENT_ID },
      response: {
        equityCurve: [{ time: 1_790_000_000_000, equity: "10000", buyAndHold: "10000" }],
      },
    },
  ],
});

/** 运行表现（SIGLA-2186）：统计指标、每笔净盈亏分桶、最近 30 个 UTC 日的每日盈亏。 */
export const deploymentPerformanceEndpoint = defineEndpoint({
  method: "GET",
  path: `${deploymentPath}/performance`,
  request: z.strictObject({ deploymentId: pathId }),
  response: z.object({ performance: deploymentPerformanceSchema }),
  errors: ["DEPLOYMENT_NOT_FOUND"],
  examples: [
    {
      name: "performance",
      request: { deploymentId: EXAMPLE_DEPLOYMENT_ID },
      response: { performance: EXAMPLE_DEPLOYMENT_PERFORMANCE },
    },
  ],
});

/** 事件翻页（新的在前，带编号 `seq`）；`kind` 逗号分隔多选（`fill,trade` = 成交记录）。 */
export const deploymentEventsEndpoint = defineEndpoint({
  method: "GET",
  path: `${deploymentPath}/events`,
  request: z.strictObject({
    deploymentId: pathId,
    limit,
    before: z.exactOptional(z.string()),
    kind: z.exactOptional(z.string()),
  }),
  response: z.object({
    events: z.array(sequencedDeploymentEventSchema),
    nextBefore: z.string().nullable(),
  }),
  errors: ["DEPLOYMENT_NOT_FOUND"],
  examples: [
    {
      name: "fills and trades",
      request: { deploymentId: EXAMPLE_DEPLOYMENT_ID, kind: "fill,trade", limit: 50 },
      response: { events: [EXAMPLE_SEQUENCED_DEPLOYMENT_EVENT], nextBefore: null },
    },
  ],
});

export const pauseDeploymentEndpoint = defineEndpoint({
  method: "POST",
  path: `${deploymentPath}/pause`,
  request: z.strictObject({ deploymentId: pathId }),
  response: deploymentBody,
  errors: LIFECYCLE_ERRORS,
  examples: [
    {
      name: "pause",
      request: { deploymentId: EXAMPLE_DEPLOYMENT_ID },
      response: DEPLOYMENT_EXAMPLE,
    },
  ],
});

/** 恢复：实盘有没清掉的仓位偏差时 `drift: "actual"` = 按交易所上的实际仓位继续（SIGLA-2048）。 */
export const resumeDeploymentEndpoint = defineEndpoint({
  method: "POST",
  path: `${deploymentPath}/resume`,
  request: z.strictObject({ deploymentId: pathId, drift: z.exactOptional(z.string()) }),
  response: deploymentBody,
  errors: [...LIFECYCLE_ERRORS, "ACCOUNT_READ_BUSY"],
  examples: [
    {
      name: "resume",
      request: { deploymentId: EXAMPLE_DEPLOYMENT_ID },
      response: DEPLOYMENT_EXAMPLE,
    },
    {
      name: "resume with the actual position",
      request: { deploymentId: EXAMPLE_DEPLOYMENT_ID, drift: "actual" },
      response: DEPLOYMENT_EXAMPLE,
    },
  ],
});

export const switchDeploymentVersionEndpoint = defineEndpoint({
  method: "POST",
  path: `${deploymentPath}/version`,
  request: z.strictObject({ deploymentId: pathId, versionId: z.string() }),
  response: deploymentBody,
  errors: LIFECYCLE_ERRORS,
  examples: [
    {
      name: "switch",
      request: { deploymentId: EXAMPLE_DEPLOYMENT_ID, versionId: EXAMPLE_VERSION_ID },
      response: DEPLOYMENT_EXAMPLE,
    },
  ],
});

/** 静音 / 取消静音开平仓与出错的推送（SIGLA-1879）。 */
export const muteDeploymentEndpoint = defineEndpoint({
  method: "POST",
  path: `${deploymentPath}/mute`,
  request: z.strictObject({ deploymentId: pathId, muted: z.boolean() }),
  response: deploymentBody,
  errors: LIFECYCLE_ERRORS,
  examples: [
    {
      name: "mute",
      request: { deploymentId: EXAMPLE_DEPLOYMENT_ID, muted: true },
      response: DEPLOYMENT_EXAMPLE,
    },
  ],
});

/** 停止：实盘二选一 `close`（缺省）/ `keep`；模拟只有平仓。已停止的原样返回。 */
export const stopDeploymentEndpoint = defineEndpoint({
  method: "POST",
  path: `${deploymentPath}/stop`,
  request: z.strictObject({ deploymentId: pathId, position: z.exactOptional(z.string()) }),
  response: deploymentBody,
  errors: [
    "DEPLOYMENT_NOT_FOUND",
    "NO_PRICE",
    "CLOSE_FAILED",
    "CANCEL_FAILED",
    "ACCOUNT_READ_BUSY",
  ],
  examples: [
    {
      name: "stop",
      request: { deploymentId: EXAMPLE_DEPLOYMENT_ID },
      response: DEPLOYMENT_EXAMPLE,
    },
    {
      name: "stop keeping the position",
      request: { deploymentId: EXAMPLE_DEPLOYMENT_ID, position: "keep" },
      response: DEPLOYMENT_EXAMPLE,
    },
  ],
});
