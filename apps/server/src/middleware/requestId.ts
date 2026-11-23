/**
 * 请求级 id = 当前 trace id（ADR-0317 §4）：每个响应带 `X-Request-Id`，500 体带同一个 `requestId`，
 * 用户报障给的 id 在 Sentry 里直接按 trace 搜得到（取代 users 路由原先的随机 UUID）。
 *
 * 取值顺序：Sentry 已初始化 → SDK 的当前 trace（它已接续入站 `sentry-trace`）；未初始化 → 入站 `sentry-trace`
 * 头里的 trace id；都没有 → 新生成 32 hex。三条路形状一致，调用方不感知 DSN 配没配。
 */
import type { MiddlewareHandler } from "hono";

import { requestIdFor } from "@sigla/observability/cloudflare";

import type { ServerEnv } from "../bindings";

export const requestIdMiddleware: MiddlewareHandler<ServerEnv> = async (c, next) => {
  const requestId = requestIdFor(c.req.header("sentry-trace"));
  c.set("requestId", requestId);
  await next();
  // 放在 next 之后：handler 直接 return 的 Response、错误处理器、边缘缓存命中换掉的响应都带上本次的 id
  // （Hono 对已定稿的响应会按原 body 重建一份再写头）。101 升级响应跳过：重建会丢 `webSocket`，它也用不着这个头。
  if (c.res.status !== 101) c.header("X-Request-Id", requestId);
};
