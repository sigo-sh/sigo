import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import {
  backtestableRangeEndpoint,
  botStrategiesEndpoint,
  createRunConfigEndpoint,
  createStrategyEndpoint,
  deleteStrategyEndpoint,
  getRunConfigEndpoint,
  getVersionEndpoint,
  listStrategiesEndpoint,
  listTemplatesEndpoint,
  quotaEndpoint,
  renameStrategyEndpoint,
  saveVersionEndpoint,
  strategyDetailEndpoint,
  updateRunConfigEndpoint,
} from "@sigla/strategy/contract";
import {
  BotIdSchema,
  createArchiveCoverageReader,
  CreateScriptRequestSchema,
  findBacktestableRange,
  listOfficialTemplates,
  RenameScriptRequestSchema,
  RunConfigRequestSchema,
  SaveVersionRequestSchema,
  StrategyListQuerySchema,
  TIMEFRAMES,
} from "@sigla/strategy/server";

import type { StrategyEnv } from "../app";
import { domainInput, HttpError, invalidVersionContent, requireId } from "../http";
import { r2ChunkBucket } from "../platform/marketArchive";
import { authed, ownerStub } from "./session";

// 策略脚本 / 版本 / 运行配置（SIGLA-1869），可回测区间（SIGLA-1871）与配额（SIGLA-1976）。线上形状在 `@sigla/strategy/contract`
//（ADR-0319）；业务规则由 domain 的请求 schema 在这里复验。版本没有改、删入口：每次保存都是新版本（spec §1）。官方模板列表带参数
// 声明与默认值（SIGLA-1885），结构化模板另带定义（SIG-207）。静态校验不过回 422 `INVALID_SCRIPT` / `INVALID_DEFINITION`，
// `issues` 里是全部问题，`detail` 是第一条。

const RangeQuerySchema = z.strictObject({
  coin: z.string().regex(/^[A-Za-z0-9]{1,20}$/),
  interval: z.enum(TIMEFRAMES),
});

export const scriptRoutes = new Hono<StrategyEnv>();

mountEndpoint(
  scriptRoutes,
  listTemplatesEndpoint,
  () => ({ templates: listOfficialTemplates() }),
  authed,
);

// 策略列表即概览（SIGLA-1976）：每条带版本数、最新版本、活跃部署摘要；SIGLA-2186 起带 Live / Paper 分开的运行汇总与顶部汇总；
// SIGLA-2187：每条带归属 Bot，`?botId=` 只看归属这个 Bot 的（顶部汇总随之只算这些）。
mountEndpoint(
  scriptRoutes,
  listStrategiesEndpoint,
  async (input, c) =>
    ownerStub(c).strategyList(domainInput(StrategyListQuerySchema, input, "query")),
  authed,
);

mountEndpoint(
  scriptRoutes,
  createStrategyEndpoint,
  async (input, c) => ({
    script: await ownerStub(c).createScript(domainInput(CreateScriptRequestSchema, input)),
  }),
  authed,
);

// 某个 Bot 的策略（SIGLA-2187）：Bot id 是 Bot 那边的不透明串，形状不对按没有处理。
mountEndpoint(
  scriptRoutes,
  botStrategiesEndpoint,
  async ({ botId }, c) => {
    const parsed = BotIdSchema.safeParse(botId);
    return { strategies: parsed.success ? await ownerStub(c).botStrategies(parsed.data) : [] };
  },
  authed,
);

mountEndpoint(
  scriptRoutes,
  strategyDetailEndpoint,
  async ({ scriptId }, c) => {
    const detail = await ownerStub(c).strategyDetail(requireId(scriptId, "SCRIPT_NOT_FOUND"));
    if (detail === null) throw new HTTPException(404, { message: "SCRIPT_NOT_FOUND" });
    return detail;
  },
  authed,
);

mountEndpoint(
  scriptRoutes,
  renameStrategyEndpoint,
  async ({ scriptId, ...input }, c) => {
    const id = requireId(scriptId, "SCRIPT_NOT_FOUND");
    const { name } = domainInput(RenameScriptRequestSchema, input);
    const script = await ownerStub(c).renameScript(id, name);
    if (script === null) throw new HTTPException(404, { message: "SCRIPT_NOT_FOUND" });
    return { script };
  },
  authed,
);

mountEndpoint(
  scriptRoutes,
  deleteStrategyEndpoint,
  async ({ scriptId }, c) => {
    const result = await ownerStub(c).deleteScript(requireId(scriptId, "SCRIPT_NOT_FOUND"));
    if (result.ok) return undefined;
    if (result.error === "script_not_found") {
      throw new HTTPException(404, { message: "SCRIPT_NOT_FOUND" });
    }
    throw new HTTPException(409, { message: "STRATEGY_HAS_ACTIVE_DEPLOYMENTS" });
  },
  authed,
);

mountEndpoint(
  scriptRoutes,
  saveVersionEndpoint,
  async ({ scriptId, ...content }, c) => {
    const id = requireId(scriptId, "SCRIPT_NOT_FOUND");
    const result = await ownerStub(c).saveVersion(
      id,
      domainInput(SaveVersionRequestSchema, content),
    );
    if (result.ok) return { version: result.version };
    switch (result.error) {
      case "script_not_found":
        throw new HTTPException(404, { message: "SCRIPT_NOT_FOUND" });
      case "template_not_found":
        throw new HTTPException(422, { message: "TEMPLATE_NOT_FOUND" });
      case "unknown_market":
        throw new HttpError(422, "UNKNOWN_MARKET", {
          detail: `Observation coin ${result.coin} is not in the market archive`,
        });
      case "invalid_definition":
      case "invalid_script":
        return invalidVersionContent(result);
    }
  },
  authed,
);

mountEndpoint(
  scriptRoutes,
  getVersionEndpoint,
  async ({ versionId }, c) => {
    const version = await ownerStub(c).getVersion(requireId(versionId, "VERSION_NOT_FOUND"));
    if (version === null) throw new HTTPException(404, { message: "VERSION_NOT_FOUND" });
    return { version };
  },
  authed,
);

mountEndpoint(
  scriptRoutes,
  createRunConfigEndpoint,
  async ({ scriptId, ...config }, c) => {
    const id = requireId(scriptId, "SCRIPT_NOT_FOUND");
    const runConfig = await ownerStub(c).createRunConfig(
      id,
      domainInput(RunConfigRequestSchema, config),
    );
    if (runConfig === null) throw new HTTPException(404, { message: "SCRIPT_NOT_FOUND" });
    return { runConfig };
  },
  authed,
);

mountEndpoint(
  scriptRoutes,
  getRunConfigEndpoint,
  async ({ runConfigId }, c) => {
    const runConfig = await ownerStub(c).getRunConfig(
      requireId(runConfigId, "RUN_CONFIG_NOT_FOUND"),
    );
    if (runConfig === null) throw new HTTPException(404, { message: "RUN_CONFIG_NOT_FOUND" });
    return { runConfig };
  },
  authed,
);

mountEndpoint(
  scriptRoutes,
  updateRunConfigEndpoint,
  async ({ runConfigId, ...config }, c) => {
    const id = requireId(runConfigId, "RUN_CONFIG_NOT_FOUND");
    const result = await ownerStub(c).updateRunConfig(
      id,
      domainInput(RunConfigRequestSchema, config),
    );
    if (result.ok) return { runConfig: result.runConfig };
    throw new HTTPException(404, {
      message: result.error === "script_not_found" ? "SCRIPT_NOT_FOUND" : "RUN_CONFIG_NOT_FOUND",
    });
  },
  authed,
);

// 可回测区间：行情是公开市场数据，不分所有者；仍走会话门，与其余端点同一道入口。staging 与 production 读同一个桶。
mountEndpoint(
  scriptRoutes,
  backtestableRangeEndpoint,
  async (input, c) => {
    const { coin, interval } = domainInput(RangeQuerySchema, input, "query");
    const reader = createArchiveCoverageReader(r2ChunkBucket(c.env.MARKET_ARCHIVE));
    const range = await findBacktestableRange(reader, coin, interval);
    if (range === null) throw new HTTPException(404, { message: "RANGE_NOT_FOUND" });
    return { range };
  },
  authed,
);

// 配额：今天（UTC）已新跑的回测数 / 上限 / 重置时刻，活跃部署数 / 上限。超了仍由发起回测（429）与启动部署（409）各自拒绝。
mountEndpoint(scriptRoutes, quotaEndpoint, async (_input, c) => ownerStub(c).quota(), authed);
