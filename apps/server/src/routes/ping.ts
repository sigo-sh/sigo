/**
 * `/api/ping/v1` —— 部署平价探针（ADR-0070 D4，绑定对象随 ADR-0083 换成 API Worker）。
 * 只证明 server 面接线正确：`curl` 打本地 `wrangler dev` 与部署 Worker 两处都 200 JSON。
 *
 * ⚠️ body **逐字冻结**（含 `service: "sigla-web"`）：本票的验收就是「新旧两处 curl 结果一致」，
 * 换字面量会让平价对拍失去判据。改名留给旧 Worker 删除之后。
 */
import { Hono } from "hono";

import { mountEndpoint } from "@sigla/contract-kit/hono";

import type { ServerEnv } from "../bindings";
import { pingEndpoint } from "../contract";

export const pingRoutes = new Hono<ServerEnv>();

mountEndpoint(
  pingRoutes,
  pingEndpoint,
  () => ({ ok: true as const, service: "sigla-web", endpoint: "ping" as const }),
  { base: pingEndpoint.path },
);
