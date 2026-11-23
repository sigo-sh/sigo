import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { mountEndpoint } from "@sigla/contract-kit/hono";
import {
  backtestDetailsEndpoint,
  getBacktestEndpoint,
  listBacktestsEndpoint,
  runBacktestEndpoint,
} from "@sigla/strategy/contract";
import {
  BacktestListQuerySchema,
  DAILY_BACKTEST_QUOTA,
  RunBacktestRequestSchema,
  ScriptBacktestRequestSchema,
} from "@sigla/strategy/server";

import type { StrategyEnv } from "../app";
import { domainInput, HttpError, requireId } from "../http";
import { authed, ownerStub } from "./session";

// 回测（spec §4）：同步跑完再回。脚本层面的失败（参数非法、脚本抛错…）也是一条回测记录（status = failed，带出错的 K 线与原因，
// 供 AI 修改后重跑）；只有找不到版本 / 配置 / 市场才是请求错误。
// - 相同的回测（版本 + 运行配置内容 + 数据段 + 数据修订号 + 引擎版本）命中复用：`reused: true`（成功码恒 200，契约固定）。
// - 每个所有者每个 UTC 日最多新跑 100 次：超了 429，`Retry-After` 到下一个 UTC 日。
// - 报告摘要随记录返回；权益曲线、逐笔交易等大块在 `GET /backtests/:id/details`（R2）。

export const backtestRoutes = new Hono<StrategyEnv>();

mountEndpoint(
  backtestRoutes,
  runBacktestEndpoint,
  async (input, c) => {
    // 运行配置给内容（SIGLA-1881 / SIGLA-1883 回测表单）：同一个脚本下按内容找现成的、没有才新建；给 id 走存好的配置。按有没有
    // `config` 分派到各自的 domain schema（不用一个大 union：校验不过时要报具体那一支的问题）。
    const result =
      input.config !== undefined
        ? await ownerStub(c).runBacktestWithConfig(domainInput(ScriptBacktestRequestSchema, input))
        : await ownerStub(c).runBacktest(domainInput(RunBacktestRequestSchema, input));
    if (result.ok) return { backtest: result.backtest, reused: result.reused };
    switch (result.error) {
      case "script_not_found":
        throw new HTTPException(404, { message: "SCRIPT_NOT_FOUND" });
      case "version_not_found":
        throw new HTTPException(404, { message: "VERSION_NOT_FOUND" });
      case "run_config_not_found":
        throw new HTTPException(404, { message: "RUN_CONFIG_NOT_FOUND" });
      case "unknown_market":
        throw new HttpError(
          422,
          "UNKNOWN_MARKET",
          "coin" in result && typeof result.coin === "string"
            ? { detail: `Observation coin ${result.coin} is not in the market archive` }
            : {},
        );
      case "quota_exceeded": {
        const seconds = Math.max(1, Math.ceil((result.resetsAt - Date.now()) / 1000));
        c.header("Retry-After", String(seconds));
        throw new HttpError(429, "BACKTEST_QUOTA_EXCEEDED", {
          detail: `at most ${DAILY_BACKTEST_QUOTA} new backtests per UTC day; resets at ${new Date(result.resetsAt).toISOString()}`,
        });
      }
    }
  },
  authed,
);

mountEndpoint(
  backtestRoutes,
  getBacktestEndpoint,
  async ({ backtestId }, c) => {
    const backtest = await ownerStub(c).getBacktest(requireId(backtestId, "BACKTEST_NOT_FOUND"));
    if (backtest === null) throw new HTTPException(404, { message: "BACKTEST_NOT_FOUND" });
    return { backtest };
  },
  authed,
);

// 回测历史（SIGLA-1976）：一个策略下各版本的回测，新的在前；`versionId` 只看某个版本，游标翻页。记录只带报告摘要。
mountEndpoint(
  backtestRoutes,
  listBacktestsEndpoint,
  async ({ scriptId, ...query }, c) => {
    const id = requireId(scriptId, "SCRIPT_NOT_FOUND");
    const result = await ownerStub(c).listBacktests(
      id,
      domainInput(BacktestListQuerySchema, query, "query"),
    );
    if (result.ok) return { backtests: result.page.items, nextBefore: result.page.nextBefore };
    throw new HTTPException(404, {
      message: result.error === "script_not_found" ? "SCRIPT_NOT_FOUND" : "VERSION_NOT_FOUND",
    });
  },
  authed,
);

mountEndpoint(
  backtestRoutes,
  backtestDetailsEndpoint,
  async ({ backtestId }, c) => {
    const result = await ownerStub(c).backtestDetails(requireId(backtestId, "BACKTEST_NOT_FOUND"));
    if (result.ok) return { details: result.details };
    // 失败的回测没有大块（只有错误与出错的 K 线，在记录里）。
    throw new HTTPException(404, {
      message: result.error === "backtest_not_found" ? "BACKTEST_NOT_FOUND" : "DETAILS_NOT_FOUND",
    });
  },
  authed,
);
