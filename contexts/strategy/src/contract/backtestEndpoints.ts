import { z } from "zod";

import { defineEndpoint } from "@sigla/contract-kit";

import { runConfigInputSchema, STRATEGY_API_BASE } from "./base";
import {
  EXAMPLE_BACKTEST_DETAILS,
  EXAMPLE_BACKTEST_RECORD,
  EXAMPLE_CUSTOM_OBSERVATION_DETAIL,
  EXAMPLE_CUSTOM_OBSERVATION_LIST_ITEM,
  EXAMPLE_OBSERVATION_UPDATE,
  EXAMPLE_STRATEGY_VERSION,
} from "./examples";
import {
  backtestDetailsSchema,
  backtestRecordSchema,
  customObservationDetailSchema,
  customObservationListItemSchema,
  observationUpdateSchema,
  strategyVersionSchema,
} from "./views";

/**
 * 回测（spec §4）与观察点库（SIG-202），挂在 `/v1`。回测同步跑完再回；脚本层面的失败也是一条回测记录（`outcome.status = failed`），
 * 只有找不到版本 / 配置 / 市场才是请求错误。相同的回测命中复用（`reused: true`，不计配额）；每个所有者每个 UTC 日最多新跑 100 次，
 * 超了 429 + `Retry-After`。入参只描述形状，区间二选一、上限等由 domain 的请求 schema 判。
 */

const EXAMPLE_SCRIPT_ID = "1b2c3d4e-5f60-4718-9a0b-1c2d3e4f5a6b";
const EXAMPLE_VERSION_ID = "2c3d4e5f-6071-4829-8b1c-2d3e4f5a6b7c";
const EXAMPLE_RUN_CONFIG_ID = "5e6f7081-92a3-4b4c-8d5e-6f708192a3b4";
const EXAMPLE_BACKTEST_ID = "3c9d1e2f-4a5b-4c6d-8e7f-0a1b2c3d4e5f";
const EXAMPLE_OBSERVATION_ID = "4d5e6f70-8192-4a3b-9c4d-5e6f708192a3";

const pathId = z.string().min(1).max(64);
/** 查询串的页长（字符串到服务端，转数字）。 */
const limit = z.exactOptional(z.coerce.number());

/** 运行配置给 id（`runConfigId`）或直接给内容（`config`，同一个脚本下按内容复用）；区间给 `from` / `to` 或 `lookback`。 */
export const runBacktestEndpoint = defineEndpoint({
  method: "POST",
  path: `${STRATEGY_API_BASE}/backtests`,
  request: z.strictObject({
    versionId: z.string(),
    runConfigId: z.exactOptional(z.string()),
    config: z.exactOptional(runConfigInputSchema),
    from: z.exactOptional(z.number()),
    to: z.exactOptional(z.number()),
    lookback: z.exactOptional(z.strictObject({ amount: z.number(), unit: z.string() })),
  }),
  response: z.object({ backtest: backtestRecordSchema, reused: z.boolean() }),
  errors: [
    "SCRIPT_NOT_FOUND",
    "VERSION_NOT_FOUND",
    "RUN_CONFIG_NOT_FOUND",
    "UNKNOWN_MARKET",
    "BACKTEST_QUOTA_EXCEEDED",
  ],
  examples: [
    {
      name: "lookback with config content",
      request: {
        versionId: EXAMPLE_VERSION_ID,
        config: { coin: "BTC", interval: "4h", leverage: 2 },
        lookback: { amount: 1, unit: "years" },
      },
      response: { backtest: EXAMPLE_BACKTEST_RECORD, reused: false },
    },
    {
      name: "absolute range with stored config",
      request: {
        versionId: EXAMPLE_VERSION_ID,
        runConfigId: EXAMPLE_RUN_CONFIG_ID,
        from: 1_780_000_000_000,
        to: 1_790_000_000_000,
      },
      response: { backtest: EXAMPLE_BACKTEST_RECORD, reused: true },
    },
  ],
});

export const getBacktestEndpoint = defineEndpoint({
  method: "GET",
  path: `${STRATEGY_API_BASE}/backtests/:backtestId`,
  request: z.strictObject({ backtestId: pathId }),
  response: z.object({ backtest: backtestRecordSchema }),
  errors: ["BACKTEST_NOT_FOUND"],
  examples: [
    {
      name: "read",
      request: { backtestId: EXAMPLE_BACKTEST_ID },
      response: { backtest: EXAMPLE_BACKTEST_RECORD },
    },
  ],
});

/** 一个策略下各版本的回测（新的在前），`versionId` 只看某个版本；`before` 传上一页的 `nextBefore`。 */
export const listBacktestsEndpoint = defineEndpoint({
  method: "GET",
  path: `${STRATEGY_API_BASE}/scripts/:scriptId/backtests`,
  request: z.strictObject({
    scriptId: pathId,
    limit,
    before: z.exactOptional(z.string()),
    versionId: z.exactOptional(z.string()),
  }),
  response: z.object({
    backtests: z.array(backtestRecordSchema),
    nextBefore: z.string().nullable(),
  }),
  errors: ["SCRIPT_NOT_FOUND", "VERSION_NOT_FOUND"],
  examples: [
    {
      name: "first page",
      request: { scriptId: EXAMPLE_SCRIPT_ID, limit: 20 },
      response: { backtests: [EXAMPLE_BACKTEST_RECORD], nextBefore: null },
    },
  ],
});

/** 权益曲线、逐笔交易等大块（R2）；失败的回测没有大块（404 `DETAILS_NOT_FOUND`）。 */
export const backtestDetailsEndpoint = defineEndpoint({
  method: "GET",
  path: `${STRATEGY_API_BASE}/backtests/:backtestId/details`,
  request: z.strictObject({ backtestId: pathId }),
  response: z.object({ details: backtestDetailsSchema }),
  errors: ["BACKTEST_NOT_FOUND", "DETAILS_NOT_FOUND"],
  examples: [
    {
      name: "details",
      request: { backtestId: EXAMPLE_BACKTEST_ID },
      response: { details: EXAMPLE_BACKTEST_DETAILS },
    },
  ],
});

// —— 观察点库（SIG-202）：App 只读库，以及把策略更新到新版观察点（存成新的策略版本）——

export const listObservationsEndpoint = defineEndpoint({
  method: "GET",
  path: `${STRATEGY_API_BASE}/observations`,
  request: z.strictObject({}),
  response: z.object({ observations: z.array(customObservationListItemSchema) }),
  errors: [],
  examples: [
    {
      name: "library",
      request: {},
      response: { observations: [EXAMPLE_CUSTOM_OBSERVATION_LIST_ITEM] },
    },
  ],
});

/** 一条的某个修订（缺省最新），带代码。 */
export const getObservationEndpoint = defineEndpoint({
  method: "GET",
  path: `${STRATEGY_API_BASE}/observations/:observationId`,
  request: z.strictObject({
    observationId: pathId,
    revision: z.exactOptional(z.coerce.number()),
  }),
  response: z.object({ observation: customObservationDetailSchema }),
  errors: ["OBSERVATION_NOT_FOUND"],
  examples: [
    {
      name: "latest",
      request: { observationId: EXAMPLE_OBSERVATION_ID },
      response: { observation: EXAMPLE_CUSTOM_OBSERVATION_DETAIL },
    },
    {
      name: "a revision",
      request: { observationId: EXAMPLE_OBSERVATION_ID, revision: 1 },
      response: { observation: EXAMPLE_CUSTOM_OBSERVATION_DETAIL },
    },
  ],
});

/** 「Update」：缺省把策略最新版本里全部落后的观察点更新到库里最新；给 `observationIds` 只更新这几条。 */
export const updateStrategyObservationsEndpoint = defineEndpoint({
  method: "POST",
  path: `${STRATEGY_API_BASE}/scripts/:scriptId/observation-updates`,
  request: z.strictObject({
    scriptId: pathId,
    observationIds: z.exactOptional(z.array(z.string())),
  }),
  response: z.object({ version: strategyVersionSchema, updates: z.array(observationUpdateSchema) }),
  status: 201,
  errors: [
    "SCRIPT_NOT_FOUND",
    "UP_TO_DATE",
    "UNKNOWN_MARKET",
    "INVALID_DEFINITION",
    "INVALID_SCRIPT",
  ],
  examples: [
    {
      name: "all stale",
      request: { scriptId: EXAMPLE_SCRIPT_ID },
      response: { version: EXAMPLE_STRATEGY_VERSION, updates: [EXAMPLE_OBSERVATION_UPDATE] },
    },
  ],
});
