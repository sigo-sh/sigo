/**
 * 按调用方（`builderCallerId` = `user:<user_id>`）计数的限流门——必须排在 `builderSessionGate`
 * **之后**（否则读不到调用方）。
 *
 * 真限流用 Workers Rate Limiting binding（`wrangler.jsonc` 的 `ratelimits`，跨 isolate 一致，
 * https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/）。binding 缺失
 * （本地 dev / 未声明）时退回 `ipRateLimit` 同款 per-isolate 滑窗，按调用方计——生产 Worker 必须声明。
 * 未鉴权前的 IP 维度兜底仍由 `ipRateLimit` 负责，两者叠加、不互相替代。
 */
import type { MiddlewareHandler } from "hono";

import type { Env, ServerEnv } from "../bindings";
import { json } from "../http";
import { rateLimited } from "./ipRateLimit";

type LimiterBindingName = {
  [K in keyof Env]-?: NonNullable<Env[K]> extends { limit: unknown } ? K : never;
}[keyof Env];

export function userRateLimit(binding: LimiterBindingName): MiddlewareHandler<ServerEnv> {
  return async (c, next) => {
    // 会话门没写调用方 = 接线错误：fail closed，别让「谁都没调用方」变成「谁都不限流」。
    const userId = c.get("builderCallerId");
    if (userId === undefined) return json({ error: "unauthorized" }, 401);

    const limiter = c.env[binding];
    const limited =
      limiter !== undefined
        ? !(await limiter.limit({ key: userId })).success
        : rateLimited(`user:${userId}`, c.get("nowMs"));
    if (limited) return json({ error: "rate limited" }, 429);
    await next();
    return;
  };
}
