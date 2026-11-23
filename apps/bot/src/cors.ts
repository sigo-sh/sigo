/**
 * 浏览器 / 桌面渲染进程直连 bot 的 CORS 门（SIGLA-1813）。
 *
 * 🔒 CORS 只是浏览器沙箱放行，不是授权：能力判定仍是 `sessionCan(session.client, capability)`，
 * 鉴权不读 `Origin`。无 `Origin` 头的请求（mobile 原生 / curl）不命中任何分支，行为不变。
 *
 * 白名单按部署环境（`vars.SIGLA_ENV`）取自 `@sigla/cors-policy`，与 `apps/server` 同一份策略（ADR-0222）：
 * staging / local 放行 testnet 站点、桌面壳与 localhost 任意端口，production 只认 sigla.pro 与桌面壳。
 */
import type { MiddlewareHandler } from "hono";
import { cors } from "hono/cors";

import { BOT_SOCKET_PATH } from "@sigla/bot/contract";
import { CLIENT_APP_VERSION_HEADER } from "@sigla/client-version/hono";
import { isAllowedOrigin, parseSiglaEnv, TRACE_PROPAGATION_HEADERS } from "@sigla/cors-policy";

import type { BotEnv } from "./app";
import type { Env } from "./bindings";

/** 预检缓存 24h（上限侧取值，浏览器可自行截短）。 */
const PREFLIGHT_MAX_AGE_SECONDS = 86_400;

const corsGate = cors({
  // 不开 credentials：token 走 Authorization 头，不用 cookie。
  // `SIGLA_ENV` 未配或非法 = 谁都拿不到 ACAO（fail-closed）。
  origin: (origin, c) =>
    isAllowedOrigin(parseSiglaEnv((c.env as Env).SIGLA_ENV), origin) ? origin : null,
  allowMethods: ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
  // web 的 Sentry SDK 给自家主机请求加的 trace 头（ADR-0317 §4），不放行则预检被拒。
  // `X-Sigla-App-Version`：最低客户端版本闸（ADR-0319 §6）的版本头。
  allowHeaders: [
    "Authorization",
    "Content-Type",
    CLIENT_APP_VERSION_HEADER,
    ...TRACE_PROPAGATION_HEADERS,
  ],
  // `X-Request-Id` = trace id（ADR-0317 §4）：web 报障时读得到。
  exposeHeaders: ["Retry-After", "X-Request-Id"],
  maxAge: PREFLIGHT_MAX_AGE_SECONDS,
});

/**
 * 注册在最外层：OPTIONS 预检不带 `Authorization`，得抢在 `methodGate`（会判 405）与 `sessionGate` 之前短路。
 * `/v1/ws` 不过 CORS：WebSocket 握手不受 CORS 约束，且 101 响应带 `webSocket` 句柄，经 hono 合并头会丢；
 * 它的门是一次性 ticket（URL query，浏览器无需自定义头）。
 */
export const corsMiddleware: MiddlewareHandler<BotEnv> = (c, next) =>
  c.req.path === BOT_SOCKET_PATH ? next() : corsGate(c, next);
