import { z } from "zod";

import { defineRpc, rpcMethod } from "@sigla/contract-kit";

import { EXAMPLE_DEPLOYMENT as EXAMPLE_DEPLOYMENT_VIEW } from "./deploymentExamples";
import { EXAMPLE_STRATEGY_OVERVIEW_ITEM, EXAMPLE_STRATEGY_VERSION } from "./examples";
import { startLiveDeploymentResultSchema } from "./liveStartViews";
import { customObservationListItemSchema, strategyOverviewItemSchema } from "./overviewViews";
import {
  checkDeploymentResultSchema,
  checkLiveDeploymentResultSchema,
  customObservationResultSchema,
  deploymentActionResultSchema,
  deploymentPreviewResultSchema,
  invalidRequestSchema,
  killSwitchPauseResultSchema,
  liveStopResultSchema,
  saveCustomObservationResultSchema,
  saveScriptVersionResultSchema,
  scriptBacktestResultSchema,
  startDeploymentResultSchema,
  stopDeploymentResultSchema,
  strategyOverviewResultSchema,
  switchVersionResultSchema,
  updateObservationsResultSchema,
} from "./rpcResults";
import { strategyGuideSchema } from "./strategyViews";

/**
 * apps/strategy 的命名入口 `StrategyRpc`（SIGLA-1876，ADR-0231 §2：bot → strategy）的线上契约：Bot 的 strategy tool 代所有者读写
 * 策略、跑回测、管理模拟 / 实盘部署与观察点库。所有者身份由调用方给（它自己验过会话），入口按所有者分派到 StrategyOwner DO。
 *
 * 入参（ADR-0319 §4 宽进）：单个对象，`ownerId` + 方法自己的字段；请求体按线上形状描述到每一层（`z.object`，本版不认识的字段在
 * 每一层都剥掉），业务规则（UUID、十进制串、区间、二选一、DSL）仍由被调方的领域 schema 校验，不过回 `invalid_request`。
 *
 * 出参：结果信封（`ok` / 列表），`looseObject` 保留领域字段原样过线，不剥不拒；字段语义与类型以 `@sigla/strategy/server` 的结果
 * 类型为准（调用方端口 `StrategyRpcPort` 按它定型）。改契约只做加法；新增字段必须可缺省。
 */

const ownerId = z.uuid();
const id = z.string();

/** Bot 与对话（SIGLA-2187）：带了就记进版本 / 部署的出处。 */
const botContext = z.object({ botId: z.string(), threadId: z.string().optional() });

const runConfig = z.object({
  coin: z.string(),
  interval: z.string(),
  leverage: z.number(),
  initialCapital: z.string().optional(),
  params: z.record(z.string(), z.union([z.number(), z.boolean()])).optional(),
  costs: z
    .object({ slippageBps: z.number().optional(), hlFeeRate: z.string().optional() })
    .optional(),
});

const lookback = z.object({ amount: z.number(), unit: z.string() });

/** 存版本：给策略 id = 追加；给名字 = 新建策略连带 v1；内容是源码或结构化定义（DSL 由被调方校验）。 */
const saveVersionRequest = z.object({
  scriptId: id.optional(),
  name: z.string().optional(),
  description: z.string().optional(),
  source: z.string().optional(),
  definition: z.unknown().optional(),
  bot: botContext.optional(),
});

/** 跑回测：版本 + 运行配置内容 + 区间（`from`/`to` 或 `lookback` 二选一）。 */
const backtestRequest = z.object({
  versionId: id,
  config: runConfig,
  from: z.number().optional(),
  to: z.number().optional(),
  lookback: lookback.optional(),
});

/** 部署（模拟 / 实盘共用）：版本 + 运行配置内容 + 回撤上限。 */
const deploymentRequest = z.object({
  versionId: id,
  config: runConfig,
  maxDrawdownPct: z.string().optional(),
  bot: botContext.optional(),
});

const observationInput = z.object({ name: z.string(), label: z.string(), kind: z.string() });

const saveObservationRequest = z.object({
  observationId: id.optional(),
  baseRevision: z.number().optional(),
  name: z.string(),
  description: z.string(),
  output: z.string(),
  inputs: z.array(observationInput).optional(),
  code: z.string(),
  bot: botContext.optional(),
});

/** 结果或「请求形状对、领域规则不过」（`invalid_request`，带第一条问题）。 */
const orInvalid = <S extends z.ZodType>(schema: S) => z.union([schema, invalidRequestSchema]);
const deploymentNotFoundSchema = z.object({
  ok: z.literal(false),
  error: z.literal("deployment_not_found"),
});

const EXAMPLE_OWNER = "7a2e4b1c-9d3f-4e5a-8b6c-1d2e3f4a5b6c";
const EXAMPLE_SCRIPT = "1b2c3d4e-5f60-4718-9a0b-1c2d3e4f5a6b";
const EXAMPLE_VERSION = "2c3d4e5f-6071-4829-8b1c-2d3e4f5a6b7c";
const EXAMPLE_DEPLOYMENT = "3c9d1e2f-4a5b-4c6d-8e7f-0a1b2c3d4e5f";
const EXAMPLE_OBSERVATION = "4d5e6f70-8192-4a3b-9c4d-5e6f708192a3";
const EXAMPLE_CONFIG = { coin: "BTC", interval: "4h", leverage: 2, params: { length: 20 } };
const DEPLOYMENT_NOT_FOUND = { ok: false, error: "deployment_not_found" } as const;
const SCRIPT = { id: EXAMPLE_SCRIPT, name: "Trend", description: "", createdAt: 1_790_000_000_000 };

export const strategyRpcContract = defineRpc({
  name: "StrategyRpc",
  methods: {
    /** DSL 指南（与被调方的校验器同一版本）。 */
    guide: rpcMethod({
      input: z.object({}),
      output: strategyGuideSchema,
      examples: [{ name: "guide", input: {}, output: { dslVersion: 1, text: "# Strategy DSL" } }],
    }),
    /** 给了 `botId` 只留归属这个 Bot（第一版由它存）的策略（SIGLA-2187）。 */
    listStrategies: rpcMethod({
      input: z.object({ ownerId, filter: z.object({ botId: z.string().optional() }).optional() }),
      output: z.array(strategyOverviewItemSchema),
      examples: [
        {
          name: "one strategy",
          input: { ownerId: EXAMPLE_OWNER, filter: { botId: "bot-1" } },
          output: [EXAMPLE_STRATEGY_OVERVIEW_ITEM],
        },
      ],
    }),
    /** 策略不存在 → `script_not_found`；指定的版本不属于它 → `version_not_found`。 */
    getStrategy: rpcMethod({
      input: z.object({
        ownerId,
        request: z.object({ scriptId: id, versionId: id.optional() }),
      }),
      output: strategyOverviewResultSchema,
      examples: [
        {
          name: "not found",
          input: { ownerId: EXAMPLE_OWNER, request: { scriptId: EXAMPLE_SCRIPT } },
          output: { ok: false, error: "script_not_found" },
        },
      ],
    }),
    saveStrategyVersion: rpcMethod({
      input: z.object({ ownerId, request: saveVersionRequest }),
      output: orInvalid(saveScriptVersionResultSchema),
      examples: [
        {
          name: "new strategy from source",
          input: {
            ownerId: EXAMPLE_OWNER,
            request: {
              name: "Trend",
              source: "strategy.entry('long', 'long');",
              bot: { botId: "bot-1" },
            },
          },
          output: {
            ok: true,
            script: SCRIPT,
            version: EXAMPLE_STRATEGY_VERSION,
          },
        },
      ],
    }),
    runStrategyBacktest: rpcMethod({
      input: z.object({ ownerId, request: backtestRequest }),
      output: orInvalid(scriptBacktestResultSchema),
      examples: [
        {
          name: "lookback one year",
          input: {
            ownerId: EXAMPLE_OWNER,
            request: {
              versionId: EXAMPLE_VERSION,
              config: EXAMPLE_CONFIG,
              lookback: { amount: 1, unit: "years" },
            },
          },
          output: { ok: false, error: "quota_exceeded", resetsAt: 1_790_006_400_000 },
        },
      ],
    }),
    // —— 观察点库（SIG-202）——
    /** 库里全部自定义观察点（最新修订，不带代码），每条带「被哪些策略的哪一版引用」。 */
    listCustomObservations: rpcMethod({
      input: z.object({ ownerId }),
      output: z.array(customObservationListItemSchema),
      examples: [{ name: "empty library", input: { ownerId: EXAMPLE_OWNER }, output: [] }],
    }),
    /** 一条的某个修订（缺省最新，带代码）；不存在 → `observation_not_found`。 */
    getCustomObservation: rpcMethod({
      input: z.object({
        ownerId,
        request: z.object({ observationId: id, revision: z.number().optional() }),
      }),
      output: orInvalid(customObservationResultSchema),
      examples: [
        {
          name: "not found",
          input: { ownerId: EXAMPLE_OWNER, request: { observationId: EXAMPLE_OBSERVATION } },
          output: { ok: false, error: "observation_not_found" },
        },
      ],
    }),
    /** 不给 `observationId` = 新建，给了 = 追加修订（带 `baseRevision` 乐观锁）。不改任何策略版本。 */
    saveCustomObservation: rpcMethod({
      input: z.object({ ownerId, request: saveObservationRequest }),
      output: orInvalid(saveCustomObservationResultSchema),
      examples: [
        {
          name: "invalid code",
          input: {
            ownerId: EXAMPLE_OWNER,
            request: {
              name: "Above average",
              description: "True when the close is above its 20-candle average.",
              output: "boolean",
              code: "return close.at(0) > ta.sma(close, 20);",
            },
          },
          output: { ok: false, error: "invalid_observation", issues: [] },
        },
      ],
    }),
    /** 策略最新版本里落后的自定义观察点改到库里最新修订，存成新的策略版本；都已最新 → `up_to_date`。 */
    updateStrategyObservations: rpcMethod({
      input: z.object({
        ownerId,
        request: z.object({
          scriptId: id,
          observationIds: z.array(id).optional(),
          bot: botContext.optional(),
        }),
      }),
      output: orInvalid(updateObservationsResultSchema),
      examples: [
        {
          name: "up to date",
          input: { ownerId: EXAMPLE_OWNER, request: { scriptId: EXAMPLE_SCRIPT } },
          output: { ok: false, error: "up_to_date" },
        },
      ],
    }),
    // —— 模拟部署（SIGLA-1880）：先检查 / 读快照建确认卡，批准后再执行 ——
    checkPaperDeployment: rpcMethod({
      input: z.object({ ownerId, request: deploymentRequest }),
      output: orInvalid(checkDeploymentResultSchema),
      examples: [
        {
          name: "quota exceeded",
          input: {
            ownerId: EXAMPLE_OWNER,
            request: { versionId: EXAMPLE_VERSION, config: EXAMPLE_CONFIG },
          },
          output: { ok: false, error: "quota_exceeded" },
        },
        {
          name: "market archive delayed",
          input: {
            ownerId: EXAMPLE_OWNER,
            request: { versionId: EXAMPLE_VERSION, config: EXAMPLE_CONFIG },
          },
          output: {
            ok: false,
            error: "unknown_market",
            coin: EXAMPLE_CONFIG.coin,
            archiveUnavailable: true,
          },
        },
      ],
    }),
    /** 部署不存在 → `deployment_not_found`；目标版本不是这个部署的脚本的版本 → `version_not_found`。不判状态。 */
    getPaperDeployment: rpcMethod({
      input: z.object({
        ownerId,
        request: z.object({ deploymentId: id, versionId: id.optional() }),
      }),
      output: deploymentPreviewResultSchema,
      examples: [
        {
          name: "not found",
          input: { ownerId: EXAMPLE_OWNER, request: { deploymentId: EXAMPLE_DEPLOYMENT } },
          output: DEPLOYMENT_NOT_FOUND,
        },
      ],
    }),
    startPaperDeployment: rpcMethod({
      input: z.object({ ownerId, request: deploymentRequest }),
      output: orInvalid(startDeploymentResultSchema),
      examples: [
        {
          name: "version not found",
          input: {
            ownerId: EXAMPLE_OWNER,
            request: { versionId: EXAMPLE_VERSION, config: EXAMPLE_CONFIG, maxDrawdownPct: "20" },
          },
          output: { ok: false, error: "version_not_found" },
        },
        {
          name: "market archive delayed",
          input: {
            ownerId: EXAMPLE_OWNER,
            request: { versionId: EXAMPLE_VERSION, config: EXAMPLE_CONFIG },
          },
          output: { ok: false, error: "no_market_data" },
        },
      ],
    }),
    pausePaperDeployment: rpcMethod({
      input: z.object({ ownerId, deploymentId: id }),
      output: deploymentActionResultSchema,
      examples: [
        {
          name: "not found",
          input: { ownerId: EXAMPLE_OWNER, deploymentId: EXAMPLE_DEPLOYMENT },
          output: DEPLOYMENT_NOT_FOUND,
        },
      ],
    }),
    stopPaperDeployment: rpcMethod({
      input: z.object({ ownerId, deploymentId: id }),
      output: stopDeploymentResultSchema,
      examples: [
        {
          name: "not found",
          input: { ownerId: EXAMPLE_OWNER, deploymentId: EXAMPLE_DEPLOYMENT },
          output: DEPLOYMENT_NOT_FOUND,
        },
      ],
    }),
    switchDeploymentVersion: rpcMethod({
      input: z.object({ ownerId, request: z.object({ deploymentId: id, versionId: id }) }),
      output: switchVersionResultSchema,
      examples: [
        {
          name: "not found",
          input: {
            ownerId: EXAMPLE_OWNER,
            request: { deploymentId: EXAMPLE_DEPLOYMENT, versionId: EXAMPLE_VERSION },
          },
          output: DEPLOYMENT_NOT_FOUND,
        },
      ],
    }),
    // —— 实盘部署（SIGLA-2056）：启动只认手机（`client` = 批准确认卡的那一端）；实盘入口碰不到模拟部署 ——
    /** 启动前检查（不写任何东西）：不判「只认手机」，其余同启动；不过的带全部原因。 */
    checkLiveDeployment: rpcMethod({
      input: z.object({ ownerId, request: deploymentRequest }),
      output: orInvalid(checkLiveDeploymentResultSchema),
      examples: [
        {
          name: "live disabled",
          input: {
            ownerId: EXAMPLE_OWNER,
            request: { versionId: EXAMPLE_VERSION, config: EXAMPLE_CONFIG },
          },
          output: {
            ok: false,
            error: "live_disabled",
            reasons: [{ code: "live_disabled", message: "Live trading is not enabled" }],
            warnings: [],
          },
        },
      ],
    }),
    /** 一个实盘部署的快照；不存在或不是实盘 → `deployment_not_found`。不判状态。 */
    getLiveDeployment: rpcMethod({
      input: z.object({ ownerId, request: z.object({ deploymentId: id }) }),
      output: deploymentPreviewResultSchema,
      examples: [
        {
          name: "not found",
          input: { ownerId: EXAMPLE_OWNER, request: { deploymentId: EXAMPLE_DEPLOYMENT } },
          output: DEPLOYMENT_NOT_FOUND,
        },
      ],
    }),
    /**
     * 运行配置给内容（按内容复用），实盘资金 = 配置里的初始资金。`grantId` = 手机上批准开实盘那张审批在交易执行环境里发的授权
     *（SIG-90）：strategy 带着它做首笔写，执行环境凭它把部署绑进实盘名册；缺或不是 UUID → `invalid_request`。`client` 是旧版
     * bot 带的批准端（SIG-90 前），新版不看。
     */
    startLiveDeployment: rpcMethod({
      input: z.object({
        ownerId,
        request: deploymentRequest,
        client: z.string().optional(),
        grantId: z.string().optional(),
      }),
      output: orInvalid(startLiveDeploymentResultSchema),
      examples: [
        {
          name: "missing grant",
          input: {
            ownerId: EXAMPLE_OWNER,
            request: { versionId: EXAMPLE_VERSION, config: EXAMPLE_CONFIG },
            client: "mobile",
          },
          output: { ok: false, error: "invalid_request", message: "grantId must be a UUID" },
        },
      ],
    }),
    pauseLiveDeployment: rpcMethod({
      input: z.object({ ownerId, deploymentId: id }),
      output: deploymentActionResultSchema,
      examples: [
        {
          name: "not found",
          input: { ownerId: EXAMPLE_OWNER, deploymentId: EXAMPLE_DEPLOYMENT },
          output: DEPLOYMENT_NOT_FOUND,
        },
      ],
    }),
    /** 停止二选一（spec §11.6）：`close` 平仓并停止，`keep` 保留持仓交给所有者（不认识的值按 `close`）。账户读限流走 RPC 错误通道。 */
    stopLiveDeployment: rpcMethod({
      input: z.object({ ownerId, deploymentId: id, position: z.string() }),
      output: z.union([liveStopResultSchema, deploymentNotFoundSchema]),
      examples: [
        {
          name: "not found",
          input: { ownerId: EXAMPLE_OWNER, deploymentId: EXAMPLE_DEPLOYMENT, position: "keep" },
          output: DEPLOYMENT_NOT_FOUND,
        },
        {
          name: "stopped",
          input: { ownerId: EXAMPLE_OWNER, deploymentId: EXAMPLE_DEPLOYMENT, position: "keep" },
          output: {
            ok: true,
            deployment: { ...EXAMPLE_DEPLOYMENT_VIEW, mode: "live", status: "stopped" },
          },
        },
        {
          name: "close failed",
          input: { ownerId: EXAMPLE_OWNER, deploymentId: EXAMPLE_DEPLOYMENT, position: "close" },
          output: { ok: false, error: "close_failed" },
        },
        {
          name: "cancel failed",
          input: { ownerId: EXAMPLE_OWNER, deploymentId: EXAMPLE_DEPLOYMENT, position: "keep" },
          output: { ok: false, error: "cancel_failed" },
        },
      ],
    }),
    /**
     * 所有者在 Bot 里拉下了 kill switch（SIGLA-2051）：strategy 先问 Bot 确认确实拉着，再暂停全部运行中的实盘部署；回暂停了几个。
     */
    killSwitchEngaged: rpcMethod({
      input: z.object({ ownerId }),
      output: killSwitchPauseResultSchema,
      examples: [{ name: "two paused", input: { ownerId: EXAMPLE_OWNER }, output: { paused: 2 } }],
    }),
  },
});

export type StrategyRpcContractDescriptor = typeof strategyRpcContract;
