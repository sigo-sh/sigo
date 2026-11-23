/**
 * 运营台非 GET 请求的 `Origin` 门（ADR-0369 §3 / §4）：`SameSite=Strict` 之外的第二道 CSRF。
 * `opsAccess`（业务路由）与 `opsAuthRoutes`（登录端点）共用这一份——认证端点也靠 cookie 改状态，不能只跑主机名门。
 *
 * 期望 origin 由 `OPS_HOSTNAME` 派生 scheme：`localhost` / `127.0.0.1` 用 `http`（本地 dev 页面在 :7300），
 * 其余一律 `https`。不是绕过开关：scheme 是主机名推导出来的，线上主机名永远拿不到 http 放行。
 */
import type { Context, MiddlewareHandler } from "hono";

import type { ServerEnv } from "../bindings";

/** 回环主机名（可带端口）：只有它们按 http 判。 */
const LOOPBACK_HOST = /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/;

/** `OPS_HOSTNAME` → 本地 http / 线上 https。 */
export function opsOriginOf(hostname: string): string {
  return `${LOOPBACK_HOST.test(hostname) ? "http" : "https"}://${hostname}`;
}

/**
 * `Origin` 是否被接受：精确等于推导出的 origin。
 * 本地 dev 的页面端口（`apps/ops` 固定 :7300）与 Worker 认的 `OPS_HOSTNAME`（`localhost`，无端口）解耦，
 * 故回环主机名不带端口时只钉 scheme + 主机名；显式带端口的 `OPS_HOSTNAME` 仍精确比对。
 */
export function isOpsOriginAllowed(origin: string | null, opsHostname: string): boolean {
  if (origin === null) return false;
  if (origin === opsOriginOf(opsHostname)) return true;
  if (!LOOPBACK_HOST.test(opsHostname) || opsHostname.includes(":")) return false;
  try {
    const parsed = new URL(origin);
    return parsed.protocol === "http:" && parsed.hostname === opsHostname;
  } catch {
    return false;
  }
}

/** 返回 403 响应表示拦截；`null` = 放行（GET 不受限）。 */
export function opsOriginRejection(c: Context<ServerEnv>): Response | null {
  if (c.req.method === "GET") return null;
  if (isOpsOriginAllowed(c.req.header("Origin") ?? null, c.env.OPS_HOSTNAME ?? "")) return null;
  return c.json({ error: "CSRF_ORIGIN_MISMATCH" }, 403);
}

export const opsOriginGate: MiddlewareHandler<ServerEnv> = async (c, next) => {
  const rejection = opsOriginRejection(c);
  if (rejection !== null) return rejection;
  return next();
};
