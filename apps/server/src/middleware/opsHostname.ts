/**
 * 运营台的「只在这个主机名上存在」门（ADR-0283 §2 / ADR-0369 §4）：`/api/ops/v1/*` 在公共 API 主机一律 404。
 *
 * 认证路由（`routes/ops/opsAuthRoutes.ts`）先于 `opsRoutes` 挂载、登录前必须能打，因此只跑本门 + Origin 门；
 * 其余运营路由的会话 / 目录判定在 `middleware/opsAccess.ts`（同样先过主机名门，复用本文件的判定）。
 */
import type { Context, MiddlewareHandler } from "hono";

import type { ServerEnv } from "../bindings";
import { json } from "../http";

/** 返回 404 响应表示主机名不符；`null` = 放行。 */
export function opsHostRejection(c: Context<ServerEnv>): Response | null {
  const opsHostname = c.env.OPS_HOSTNAME;
  if (
    opsHostname === undefined ||
    opsHostname === "" ||
    new URL(c.req.url).hostname !== opsHostname
  )
    return json({ error: "not found" }, 404);
  return null;
}

export const opsHostname: MiddlewareHandler<ServerEnv> = async (c, next) => {
  const rejection = opsHostRejection(c);
  if (rejection !== null) return rejection;
  c.header("Cache-Control", "no-store");
  return next();
};
