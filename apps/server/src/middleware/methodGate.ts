/**
 * 单方法端点的 405 契约。
 *
 * 为什么不用 `app.get()` / `app.post()`：Hono 对「路径命中、方法不符」返 **404**，而本服务的既有契约是
 * **405 method not allowed**（curl 可验的差别，且 404 会把「端点不存在」和「方法用错」混成一个码）。
 * 故路由一律注册成 `app.all(path, methodGate(...), …)`，由本门显式判方法。
 */
import type { MiddlewareHandler } from "hono";

import type { ServerEnv } from "../bindings";
import { json } from "../http";

export function methodGate(method: "GET" | "POST"): MiddlewareHandler<ServerEnv> {
  return async (c, next) => {
    if (c.req.method !== method) return json({ error: "method not allowed" }, 405);
    await next();
    return;
  };
}
