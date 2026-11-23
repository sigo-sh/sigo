import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { STRATEGY_API_BASE } from "@sigla/strategy/contract";

import type { Env } from "./bindings";
import { clientVersionMiddleware } from "./clientVersion";
import { corsMiddleware } from "./cors";
import { errorResponse, requestIdMiddleware } from "./http";
import { backtestRoutes } from "./routes/backtests";
import { deploymentRoutes } from "./routes/deployments";
import { observationRoutes } from "./routes/observations";
import { scriptRoutes } from "./routes/scripts";
import { versionRoute } from "./routes/version";

export interface StrategyEnv {
  Bindings: Env;
  Variables: {
    /** 本请求的 trace id（32 hex，ADR-0317 §4）：响应头 `X-Request-Id` 与 500 体的 `requestId`。 */
    requestId: string;
    /** sessionGate 通过后写入：会话所属所有者（= StrategyOwner DO 名）。 */
    userId: string;
    sessionClient: "mobile" | "web" | "desktop";
  };
}

/**
 * 版本化的客户端路由（ADR-0319 §3）：全部挂在 `STRATEGY_API_BASE`（`/v1`）下，端点由 `@sigla/strategy/contract` 的描述符
 * `mountEndpoint` 挂载（SIG-228）；破坏性改动开 `/v2` 并存。
 */
function createV1Routes() {
  return new Hono<StrategyEnv>()
    .route("/", scriptRoutes)
    .route("/", backtestRoutes)
    .route("/", deploymentRoutes)
    .route("/", observationRoutes);
}

/**
 * composition root：mobile 原生客户端 + 白名单 origin 的浏览器 / 桌面。`/version` 是唯一不带版本的路由。Bot 经 service binding 走
 * 命名入口 `StrategyRpc`（routes/strategyRpc.ts），不经这里。
 */
export function createStrategyApp() {
  return (
    new Hono<StrategyEnv>()
      .use("*", requestIdMiddleware)
      .use("*", corsMiddleware)
      // 最低客户端版本闸（ADR-0319 §6）：CORS 之后（预检先短路、426 带 ACAO）、路由之前。
      .use("*", clientVersionMiddleware)
      .route(STRATEGY_API_BASE, createV1Routes())
      .route("/", versionRoute)
      .notFound(() => {
        throw new HTTPException(404, { message: "NOT_FOUND" });
      })
      .onError(errorResponse)
  );
}
