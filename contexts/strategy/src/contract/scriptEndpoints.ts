import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { runConfigInputSchema, STRATEGY_API_BASE } from "./base";
import {
  EXAMPLE_BACKTESTABLE_RANGE,
  EXAMPLE_BOT_STRATEGY,
  EXAMPLE_OFFICIAL_TEMPLATE_LISTING,
  EXAMPLE_QUOTA_USAGE,
  EXAMPLE_STORED_RUN_CONFIG,
  EXAMPLE_STRATEGY_DETAIL,
  EXAMPLE_STRATEGY_LIST,
  EXAMPLE_STRATEGY_VERSION,
} from "./examples";
import {
  backtestableRangeSchema,
  botStrategySchema,
  officialTemplateSchema,
  quotaUsageSchema,
  storedRunConfigSchema,
  strategyDetailSchema,
  strategyListSchema,
  strategyScriptSchema,
  strategyVersionSchema,
} from "./views";

/**
 * 策略脚本 / 版本 / 运行配置、可回测区间与配额（SIGLA-1869 / SIGLA-1976），挂在 `/v1`。全部要所有者会话（Bearer，传输关注点）。
 * 入参只描述形状：名字长度、源码上限、运行配置的格式与区间等业务规则由 domain 的请求 schema 在 handler 里判，不过回 400 带 `detail`
 *（给 AI 改参数用）。路径里的 id 不合 UUID 形状一律当「不存在」（404），不回 400。
 */

const EXAMPLE_SCRIPT_ID = "1b2c3d4e-5f60-4718-9a0b-1c2d3e4f5a6b";
const EXAMPLE_VERSION_ID = "2c3d4e5f-6071-4829-8b1c-2d3e4f5a6b7c";
const EXAMPLE_RUN_CONFIG_ID = "5e6f7081-92a3-4b4c-8d5e-6f708192a3b4";
const EXAMPLE_SCRIPT = {
  id: EXAMPLE_SCRIPT_ID,
  name: "Trend",
  description: "",
  createdAt: 1_790_000_000_000,
};
const EXAMPLE_CONFIG = { coin: "BTC", interval: "4h", leverage: 2 };

const pathId = z.string().min(1).max(64);
/** 版本内容没过校验：`issues` 是全部问题（结构化定义或脚本静态校验），`detail` 是第一条。 */
const VERSION_CONTENT_ERRORS = ["UNKNOWN_MARKET", "INVALID_DEFINITION", "INVALID_SCRIPT"] as const;

export const listTemplatesEndpoint = defineEndpoint({
  method: "GET",
  path: `${STRATEGY_API_BASE}/templates`,
  request: z.strictObject({}),
  response: z.object({ templates: z.array(officialTemplateSchema) }),
  errors: [],
  examples: [
    {
      name: "one template",
      request: {},
      response: { templates: [EXAMPLE_OFFICIAL_TEMPLATE_LISTING] },
    },
  ],
});

/** 策略列表即概览 + 顶部汇总（SIGLA-2186）；`botId` 只看归属这个 Bot 的（SIGLA-2187）。 */
export const listStrategiesEndpoint = defineEndpoint({
  method: "GET",
  path: `${STRATEGY_API_BASE}/scripts`,
  request: z.strictObject({ botId: z.exactOptional(z.string()) }),
  response: strategyListSchema,
  errors: [],
  examples: [
    { name: "all strategies", request: {}, response: EXAMPLE_STRATEGY_LIST },
    { name: "one bot's", request: { botId: "bot-1" }, response: EXAMPLE_STRATEGY_LIST },
  ],
});

export const createStrategyEndpoint = defineEndpoint({
  method: "POST",
  path: `${STRATEGY_API_BASE}/scripts`,
  request: z.strictObject({ name: z.string(), description: z.exactOptional(z.string()) }),
  response: z.object({ script: strategyScriptSchema }),
  status: 201,
  errors: [],
  examples: [{ name: "create", request: { name: "Trend" }, response: { script: EXAMPLE_SCRIPT } }],
});

/** 某个 Bot 的策略（Bot 资料页、删 Bot 提示用）：Bot id 是 Bot 那边的不透明串，形状不对按没有处理。 */
export const botStrategiesEndpoint = defineEndpoint({
  method: "GET",
  path: `${STRATEGY_API_BASE}/bots/:botId/strategies`,
  request: z.strictObject({ botId: pathId }),
  response: z.object({ strategies: z.array(botStrategySchema) }),
  errors: [],
  examples: [
    { name: "one", request: { botId: "bot-1" }, response: { strategies: [EXAMPLE_BOT_STRATEGY] } },
  ],
});

export const strategyDetailEndpoint = defineEndpoint({
  method: "GET",
  path: `${STRATEGY_API_BASE}/scripts/:scriptId`,
  request: z.strictObject({ scriptId: pathId }),
  response: strategyDetailSchema,
  errors: ["SCRIPT_NOT_FOUND"],
  examples: [
    { name: "detail", request: { scriptId: EXAMPLE_SCRIPT_ID }, response: EXAMPLE_STRATEGY_DETAIL },
  ],
});

export const renameStrategyEndpoint = defineEndpoint({
  method: "PATCH",
  path: `${STRATEGY_API_BASE}/scripts/:scriptId`,
  request: z.strictObject({ scriptId: pathId, name: z.string() }),
  response: z.object({ script: strategyScriptSchema }),
  errors: ["VALIDATION_ERROR", "SCRIPT_NOT_FOUND"],
  examples: [
    {
      name: "rename",
      request: { scriptId: EXAMPLE_SCRIPT_ID, name: "BTC Trend" },
      response: { script: { ...EXAMPLE_SCRIPT, name: "BTC Trend" } },
    },
  ],
});

export const deleteStrategyEndpoint = defineEndpoint({
  method: "DELETE",
  path: `${STRATEGY_API_BASE}/scripts/:scriptId`,
  request: z.strictObject({ scriptId: pathId }),
  response: z.undefined(),
  status: 204,
  errors: ["SCRIPT_NOT_FOUND", "STRATEGY_HAS_ACTIVE_DEPLOYMENTS"],
  examples: [{ name: "delete", request: { scriptId: EXAMPLE_SCRIPT_ID }, response: undefined }],
});

/** 存新版本：官方模板 id、脚本源码或结构化定义三选一（domain 判）。定义的 DSL 由 domain 校验。 */
export const saveVersionEndpoint = defineEndpoint({
  method: "POST",
  path: `${STRATEGY_API_BASE}/scripts/:scriptId/versions`,
  request: z.strictObject({
    scriptId: pathId,
    templateId: z.exactOptional(z.string()),
    source: z.exactOptional(z.string()),
    definition: z.exactOptional(z.unknown()),
  }),
  response: z.object({ version: strategyVersionSchema }),
  status: 201,
  errors: ["SCRIPT_NOT_FOUND", "TEMPLATE_NOT_FOUND", ...VERSION_CONTENT_ERRORS],
  examples: [
    {
      name: "from source",
      request: { scriptId: EXAMPLE_SCRIPT_ID, source: 'strategy.entry("long", "long");' },
      response: { version: EXAMPLE_STRATEGY_VERSION },
    },
  ],
});

export const getVersionEndpoint = defineEndpoint({
  method: "GET",
  path: `${STRATEGY_API_BASE}/versions/:versionId`,
  request: z.strictObject({ versionId: pathId }),
  response: z.object({ version: strategyVersionSchema }),
  errors: ["VERSION_NOT_FOUND"],
  examples: [
    {
      name: "version",
      request: { versionId: EXAMPLE_VERSION_ID },
      response: { version: EXAMPLE_STRATEGY_VERSION },
    },
  ],
});

export const createRunConfigEndpoint = defineEndpoint({
  method: "POST",
  path: `${STRATEGY_API_BASE}/scripts/:scriptId/run-configs`,
  request: runConfigInputSchema.extend({ scriptId: pathId }),
  response: z.object({ runConfig: storedRunConfigSchema }),
  status: 201,
  errors: ["SCRIPT_NOT_FOUND"],
  examples: [
    {
      name: "create",
      request: { scriptId: EXAMPLE_SCRIPT_ID, ...EXAMPLE_CONFIG },
      response: { runConfig: EXAMPLE_STORED_RUN_CONFIG },
    },
  ],
});

export const getRunConfigEndpoint = defineEndpoint({
  method: "GET",
  path: `${STRATEGY_API_BASE}/run-configs/:runConfigId`,
  request: z.strictObject({ runConfigId: pathId }),
  response: z.object({ runConfig: storedRunConfigSchema }),
  errors: ["RUN_CONFIG_NOT_FOUND"],
  examples: [
    {
      name: "read",
      request: { runConfigId: EXAMPLE_RUN_CONFIG_ID },
      response: { runConfig: EXAMPLE_STORED_RUN_CONFIG },
    },
  ],
});

export const updateRunConfigEndpoint = defineEndpoint({
  method: "PUT",
  path: `${STRATEGY_API_BASE}/run-configs/:runConfigId`,
  request: runConfigInputSchema.extend({ runConfigId: pathId }),
  response: z.object({ runConfig: storedRunConfigSchema }),
  errors: ["RUN_CONFIG_NOT_FOUND", "SCRIPT_NOT_FOUND"],
  examples: [
    {
      name: "replace",
      request: { runConfigId: EXAMPLE_RUN_CONFIG_ID, ...EXAMPLE_CONFIG, leverage: 3 },
      response: { runConfig: EXAMPLE_STORED_RUN_CONFIG },
    },
  ],
});

/** 可回测区间（SIGLA-1871）：按币种、周期查行情归档的覆盖范围。 */
export const backtestableRangeEndpoint = defineEndpoint({
  method: "GET",
  path: `${STRATEGY_API_BASE}/archive/range`,
  request: z.strictObject({ coin: z.string(), interval: z.string() }),
  response: z.object({ range: backtestableRangeSchema }),
  errors: ["RANGE_NOT_FOUND"],
  examples: [
    {
      name: "btc 1m",
      request: { coin: "BTC", interval: "1m" },
      response: { range: EXAMPLE_BACKTESTABLE_RANGE },
    },
  ],
});

/** 今天（UTC）已新跑的回测数 / 上限 / 重置时刻，活跃部署数 / 上限。 */
export const quotaEndpoint = defineEndpoint({
  method: "GET",
  path: `${STRATEGY_API_BASE}/quota`,
  request: z.strictObject({}),
  response: quotaUsageSchema,
  errors: [],
  examples: [{ name: "usage", request: {}, response: EXAMPLE_QUOTA_USAGE }],
});
