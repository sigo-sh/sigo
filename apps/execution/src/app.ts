import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";

import { EXECUTION_API_BASE } from "@sigla/trade-execution/contract";

import type { Env } from "./bindings";
import { clientVersionMiddleware } from "./clientVersion";
import { corsMiddleware } from "./cors";
import { errorResponse, requestIdMiddleware } from "./http";
import type { ExecutionIdentity } from "./owner/ExecutionOwner";
import { approvalRoutes } from "./routes/approvals";
import { delegationRoutes } from "./routes/delegations";
import { liveDeploymentRoutes } from "./routes/liveDeployments";
import { routineGrantRoutes } from "./routes/routineGrants";
import { tradingPolicyRoutes } from "./routes/tradingPolicy";
import { versionRoute } from "./routes/version";

export interface ExecutionEnv {
  Bindings: Env;
  Variables: {
    /** 本请求的 trace id（32 hex，ADR-0317 §4）。 */
    requestId: string;
    /** sessionGate 通过后写入：会话所属所有者（= ExecutionOwner DO 名）与签发端。 */
    owner: ExecutionIdentity;
  };
}

/**
 * 版本化的客户端路由（ADR-0319 §3：bot / strategy / execution 为 `/v1/*`）：全部挂在 `EXECUTION_API_BASE`（`/v1`）下，唯一例外是
 * `/version`。破坏性改动开 `/v2` 并存，不改这一份。
 */
function createV1Routes() {
  return new Hono<ExecutionEnv>()
    .route("/", delegationRoutes)
    .route("/", tradingPolicyRoutes)
    .route("/", approvalRoutes)
    .route("/", liveDeploymentRoutes)
    .route("/", routineGrantRoutes);
}

/**
 * composition root：mobile 原生客户端 + 白名单 origin 的浏览器 / 桌面（两壳改连本 Worker 在 SIG-89）。bot / strategy 经 service binding
 * 走命名入口 `TradeExecutionRpc`（rpc/TradeExecutionRpc.ts），不经这里。
 */
export function createExecutionApp() {
  return (
    new Hono<ExecutionEnv>()
      .use("*", requestIdMiddleware)
      .use("*", corsMiddleware)
      // 最低客户端版本闸（ADR-0319 §6）：CORS 之后（预检先短路、426 带 ACAO）、路由之前。
      .use("*", clientVersionMiddleware)
      .route(EXECUTION_API_BASE, createV1Routes())
      .route("/", versionRoute)
      .notFound(() => {
        throw new HTTPException(404, { message: "NOT_FOUND" });
      })
      .onError(errorResponse)
  );
}
