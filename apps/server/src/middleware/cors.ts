/**
 * 跨源访问控制（ADR-0083 D3）——**取代**已退役的 `isSameOrigin` / `isCrossOriginRead`。
 *
 * 两壳（web SPA + RN App）跨源消费本服务是**受支持形态**，不是需要开洞的例外：跨源之后 `Origin`
 * 与本站 origin 永远不相等，同源守卫留着 = 谁都进不来。
 *
 * 🔒 安全性判定为**中性、非降级**：`isSameOrigin` 本就只挡「别的站点的浏览器 JS」——`curl -H "Origin:
 * https://sigla.pro"` 一行即可伪造，CORS allowlist 挡的是**同一类**攻击面。`/api/builder/v1/sign` 的真防线
 * 一直是会话门（users 会话 Bearer），此后它是唯一的门。**CORS 只约束浏览器**，非浏览器滥用是存量债（限流硬化另开票）。
 */
import type { MiddlewareHandler } from "hono";
import { cors } from "hono/cors";

import { CLIENT_APP_VERSION_HEADER } from "@sigla/client-version/hono";
import { isAllowedOrigin, parseSiglaEnv, TRACE_PROPAGATION_HEADERS } from "@sigla/cors-policy";
import { PUBLIC_READ_PATH_PREFIXES } from "@sigla/observability";

import type { Env, ServerEnv } from "../bindings";

/**
 * 预检结果的缓存时长。24h 是上限侧取值；浏览器可自行截短。
 */
const PREFLIGHT_MAX_AGE_SECONDS = 86_400;

/**
 * Builder 签名端点的 token 与 JSON 请求体会触发预检。`sentry-trace` / `baggage` 是客户端 Sentry SDK 给自家主机
 * 请求加的 trace 头（ADR-0317 §4）：不放行，带头请求的预检就被拒。
 */
const ALLOWED_HEADERS = [
  "Authorization",
  "Content-Type",
  CLIENT_APP_VERSION_HEADER,
  ...TRACE_PROPAGATION_HEADERS,
];

/** 用户资料与会话管理也走来源白名单。 */
const ALLOWED_METHODS = ["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"];

/*
 * **公开读端**的路径前缀 = `@sigla/observability` 的 `PUBLIC_READ_PATH_PREFIXES`——ACAO 钉 `*` 的适用面，
 * 同一份列表也是客户端 `tracePropagationTargets` 的排除面（不加 trace 头、免预检，SIG-45 review #5）。
 * `/api/builder/v1/sign` 走 allowlist 门；它带凭据，`*` 在那里是真洞。
 *
 * 🔴 **新公开读面必须显式进那个列表**（SIGLA-429 D2 把单常量改成列表）：漏了不会报错，只会静默落进
 * allowlist 门拿到 `Vary: Origin` ⇒ `edgeCache` 当场拒缓（那条守卫是故意的），端点的缓存整条白写。
 */

/**
 * 带凭据面的 CORS 门：ACAO 逐请求回显 `Origin`（响应随 `Origin` 变，hono 自动补 `Vary: Origin`）。
 * allowlist 外来源拿不到 ACAO，浏览器侧被拦。
 *
 * `/api/builder/v1/sign` 是 POST、没有共享缓存，故边缘缓存的 `Vary` 风险不适用。
 */
const credentialedCors = cors({
  // allowlist 按部署环境取（`vars.SIGLA_ENV`，ADR-0222）；未配或非法 = 谁都拿不到 ACAO，故意的早失败（ADR-0083 D6），
  // 别加 `*` 兜底把它变成静默通过（公开读端的 `*` 是按路径给的，见 `publicReadCors`，不是兜底先例）。
  origin: (origin, c) =>
    isAllowedOrigin(parseSiglaEnv((c.env as Env).SIGLA_ENV), origin) ? origin : null,
  allowMethods: ALLOWED_METHODS,
  allowHeaders: ALLOWED_HEADERS,
  exposeHeaders: ["Retry-After", "X-Request-Id"],
  maxAge: PREFLIGHT_MAX_AGE_SECONDS,
});

/**
 * 公开读端的 CORS 门：**ACAO 钉死 `*`，响应不再随 `Origin` 变**（hono 在 `origin: "*"` 下不写 `Vary: Origin`）。
 *
 * 🔴 **这是开边缘缓存的前置条件，不是配套优化**（ADR-0084 D5）：CF 边缘**只认 `Vary: Accept-Encoding`**，
 * `Vary: Origin` 白写。而 RN mobile 与 curl **不带 `Origin`** ⇒ 它们的响应完全没有 ACAO 头（实测）——
 * 这份响应一旦被边缘缓存，浏览器命中即 CORS 红。逐请求回显的写法与共享缓存**不能共存**。
 *
 * 安全性判定为**中性**：这些端点零凭据、零 auth、纯公开的 Polymarket 数据，回显 `Origin` 本就没有
 * 任何安全价值——它挡不住 `curl -H "Origin: …"`，只挡浏览器里的别站 JS 去读**公开数据**。
 */
const publicReadCors = cors({
  origin: "*",
  allowMethods: ["GET", "OPTIONS"],
  // 客户端已把公开读端排除出 tracePropagationTargets；老版本客户端仍可能带 trace 头，预检照旧放行。
  allowHeaders: [...TRACE_PROPAGATION_HEADERS],
  exposeHeaders: ["Retry-After", "X-Request-Id"],
  maxAge: PREFLIGHT_MAX_AGE_SECONDS,
});

/**
 * 全服务的 CORS 门。**必须注册在最外层**：OPTIONS 预检不带 `Authorization`、也不该消耗配额，
 * 得抢在 `methodGate`（单方法端点会把 OPTIONS 判成 405）与 `ipRateLimit` 之前短路掉。
 *
 * 按路径和实际方法分派到上面两条门。**默认是 allowlist 那条**（未知路径 fail-closed），公开读端要显式落进
 * `PUBLIC_READ_PATH_PREFIXES` 才拿得到 `*`。
 */
export const corsMiddleware: MiddlewareHandler<ServerEnv> = (c, next) => {
  const method =
    c.req.method === "OPTIONS" ? c.req.header("Access-Control-Request-Method") : c.req.method;
  return method === "GET" &&
    PUBLIC_READ_PATH_PREFIXES.some((prefix) => c.req.path.startsWith(prefix))
    ? publicReadCors(c, next)
    : credentialedCors(c, next);
};
