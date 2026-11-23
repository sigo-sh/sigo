/**
 * 运营台鉴权门（ADR-0369 §3 / §4 / §9，SIG-261），挂在 `/api/ops/v1/*` 最前：
 *
 * 1. 主机名不是 `OPS_HOSTNAME` → 404（公共 API 主机上运营路由不存在）——判定与 `middleware/opsHostname.ts` 同一份。
 * 2. 非 GET 请求校验 `Origin`：必须等于 `OPS_HOSTNAME` 推导出的 origin，不等 → 403
 *    （`SameSite=Strict` 之外的第二道 CSRF）——与认证端点共用 `middleware/opsOrigin.ts`。
 * 3. 读 cookie `__Host-sigla_ops` → 查 `ops_sessions`（未过期）→ 目录现查该人 `status = active`：
 *    无 cookie / 会话查无 / 已过期 → 401 `UNAUTHORIZED`；人不存在或已停用 → 403 `OPERATOR_DENIED`。
 * 4. 会话未完成第二因子（`totp_verified_at` 为 NULL）→ 403 `TOTP_ENROLLMENT_REQUIRED`：
 *    单因子会话只能打 `/auth/*`（`/auth/me`、`/auth/logout`、`/auth/totp/enroll/*`）。
 * 5. 未绑 `USER_DB` → 503（fail closed）。
 *
 * 目录每请求现查，不缓存：停用当场失权。通过后把调用方写进 `c.var.operator`，各用例据此判角色、写审计。
 * 认证端点（`/api/ops/v1/auth/*`）先于本门挂载，只跑主机名门 + Origin 门，登录前必须能打。
 */
import type { MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";

import { OPS_SESSION_COOKIE, resolveOpsSession } from "@sigla/users/server";

import type { ServerEnv } from "../bindings";
import { json } from "../http";
import { opsAuthDependencies } from "./opsAuthDependencies";
import { opsHostRejection } from "./opsHostname";
import { opsOriginRejection } from "./opsOrigin";

export const opsAccess: MiddlewareHandler<ServerEnv> = async (c, next) => {
  const hostRejection = opsHostRejection(c);
  if (hostRejection !== null) return hostRejection;
  c.header("Cache-Control", "no-store");

  const originRejection = opsOriginRejection(c);
  if (originRejection !== null) return originRejection;

  if (!c.env.USER_DB) return c.json({ error: "OPS_UNAVAILABLE" }, 503);

  const deps = opsAuthDependencies(c);
  const resolution = await resolveOpsSession(deps, getCookie(c, OPS_SESSION_COOKIE) ?? null);
  if (resolution.kind === "unauthorized") return c.json({ error: "UNAUTHORIZED" }, 401);
  if (resolution.kind === "denied") return c.json({ error: "OPERATOR_DENIED" }, 403);
  if (!resolution.mfaVerified) return c.json({ error: "TOTP_ENROLLMENT_REQUIRED" }, 403);

  c.set("operator", {
    operatorId: resolution.operator.operatorId,
    role: resolution.operator.role,
    via: "console",
    requestId: deps.requestId,
  });
  return next();
};
