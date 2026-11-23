/**
 * 浏览器 / 桌面渲染进程直连 strategy 的 CORS 门（同 apps/bot）。CORS 只是浏览器沙箱放行，不是授权：鉴权只认 Bearer。
 * 白名单按部署环境（`vars.SIGLA_ENV`）取自 `@sigla/cors-policy`（ADR-0222）。
 */
import type { MiddlewareHandler } from "hono";
import { cors } from "hono/cors";

import { CLIENT_APP_VERSION_HEADER } from "@sigla/client-version/hono";
import { isAllowedOrigin, parseSiglaEnv, TRACE_PROPAGATION_HEADERS } from "@sigla/cors-policy";

import type { StrategyEnv } from "./app";
import type { Env } from "./bindings";

const PREFLIGHT_MAX_AGE_SECONDS = 86_400;

/** 注册在最外层：OPTIONS 预检不带 `Authorization`，要抢在 `methodGate` 与 `sessionGate` 之前短路。 */
export const corsMiddleware: MiddlewareHandler<StrategyEnv> = cors({
  // `SIGLA_ENV` 未配或非法 = 谁都拿不到 ACAO（fail-closed）。
  origin: (origin, c) =>
    isAllowedOrigin(parseSiglaEnv((c.env as Env).SIGLA_ENV), origin) ? origin : null,
  allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  // web 的 Sentry SDK 给自家主机请求加的 trace 头（ADR-0317 §4），不放行则预检被拒。
  // `X-Sigla-App-Version`：最低客户端版本闸（ADR-0319 §6）的版本头。
  allowHeaders: [
    "Authorization",
    "Content-Type",
    CLIENT_APP_VERSION_HEADER,
    ...TRACE_PROPAGATION_HEADERS,
  ],
  // `X-Request-Id` = trace id（ADR-0317 §4）：web 报障时读得到。
  exposeHeaders: ["X-Request-Id", "Retry-After"],
  maxAge: PREFLIGHT_MAX_AGE_SECONDS,
});
