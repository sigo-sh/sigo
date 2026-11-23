/**
 * 运营台集成测试摆设（SIG-261）：种运营人员 + 种 `ops_sessions` 会话行 + 打运营台主机名的请求。
 * 必须在 `resetUsers()` 之后调 `setupOps()`（只配 `OPS_HOSTNAME`；目录与会话都直写 USER_DB）。
 *
 * 会话语义（ADR-0369 §3）：`seedOperator` 顺带签一条 12 小时会话，`ops()` 默认带 `__Host-sigla_ops` cookie；
 * 负例用 `ops(..., null)`（不带 cookie）、`{ sessionToken }`（未知 token）、或 `seedSession` 指定过期时刻。
 */
import { env } from "cloudflare:workers";

import { newUlid } from "@sigla/shared-kernel/server";
import {
  hashUserSecret,
  OPS_SESSION_COOKIE,
  OPS_SESSION_TTL_MS,
  userCredentials,
  type OperatorRole,
  type OperatorStatus,
} from "@sigla/users/server";

import { app, clock, runtime } from "../../users/testing/pairingTestKit";

export const OPS_HOST = "ops.sigla.test";
export const PUBLIC_HOST = "api.sigla.test";
/** 运营台的浏览器 origin：非 GET 请求的 `Origin` 归这里。 */
export const OPS_ORIGIN = `https://${OPS_HOST}`;

export function setupOps(): void {
  Object.assign(runtime, { OPS_HOSTNAME: OPS_HOST });
}

export function teardownOps(): void {
  // 负例可能清掉 `USER_DB` / `OPS_HOSTNAME`：每例收尾都还原（`runtime` 是模块级共享对象）。
  Object.assign(runtime, { OPS_HOSTNAME: undefined, USER_DB: env.USER_DB });
}

export interface TestOperator {
  readonly operatorId: string;
  readonly email: string;
  readonly role: OperatorRole;
  /** `ops()` 默认带的会话 cookie 值。 */
  readonly sessionToken: string;
}

/** 只需一条会话就能当调用方：新加的运营人员不经过 `seedOperator` 时用。 */
export interface TestSession {
  readonly sessionToken: string;
}

export interface SessionOptions {
  /** 会话创建时刻，缺省 = 测试时钟当前时刻。 */
  readonly createdAtMs?: number;
  /** 会话过期时刻，缺省 = 创建后 12 小时；给过去的值即造「已过期会话」。 */
  readonly expiresAtMs?: number;
  /**
   * 是否已完成第二因子，缺省 true（模拟 TOTP / 恢复码登录）。
   * false = 单因子会话：`opsAccess` 对业务 API 一律 403 `TOTP_ENROLLMENT_REQUIRED`。
   */
  readonly secondFactor?: boolean;
}

/** 直写 `ops_sessions`（模拟登录端点签发的会话；库里只存 hash）。返回明文 token 供 cookie 用。 */
export async function seedSession(
  operatorId: string,
  options: SessionOptions = {},
): Promise<string> {
  const token = userCredentials.randomToken();
  const createdAtMs = options.createdAtMs ?? clock.now();
  const expiresAtMs = options.expiresAtMs ?? createdAtMs + OPS_SESSION_TTL_MS;
  const secondFactor = options.secondFactor ?? true;
  await env.USER_DB.prepare(
    `INSERT INTO ops_sessions(token_hash,operator_id,created_at,expires_at,user_agent,totp_verified_at)
    VALUES (?,?,?,?,?,?)`,
  )
    .bind(
      await hashUserSecret(token),
      operatorId,
      new Date(createdAtMs).toISOString(),
      new Date(expiresAtMs).toISOString(),
      "ops-test-kit",
      secondFactor ? new Date(createdAtMs).toISOString() : null,
    )
    .run();
  return token;
}

/** 直写目录（模拟 runbook 的 `wrangler d1 execute` 种首个权限管理员）；`email` 可指定，供认证票按已知邮箱登录。 */
export async function seedOperator(
  role: OperatorRole,
  status: OperatorStatus = "active",
  email?: string,
): Promise<TestOperator> {
  const operatorId = newUlid();
  const normalized =
    email?.trim().toLowerCase() ?? `${role}-${operatorId.slice(-8).toLowerCase()}@sigla.pro`;
  const at = new Date(clock.now()).toISOString();
  await env.USER_DB.prepare(
    `INSERT INTO operators(operator_id,email,display_name,role,status,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?)`,
  )
    .bind(operatorId, normalized, role, role, status, at, at)
    .run();
  return { operatorId, email: normalized, role, sessionToken: await seedSession(operatorId) };
}

/** 运营台请求：默认带会话 cookie；`as = null` 不带（未登录负例）。非 GET 默认带同源 `Origin`。 */
export async function ops(
  path: string,
  as: TestSession | null,
  init: {
    method?: string;
    body?: unknown;
    host?: string;
    /** 覆盖 `Origin`；`null` = 不带（用来验证非 GET 的跨站拒绝）。 */
    origin?: string | null;
    /** 额外请求头（负例：带 Authorization 也不能替代会话）。 */
    headers?: Record<string, string>;
  } = {},
): Promise<Response> {
  const method = init.method ?? "GET";
  const host = init.host ?? OPS_HOST;
  const headers: Record<string, string> = { ...init.headers };
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  if (as !== null) headers["Cookie"] = sessionCookie(as.sessionToken);
  if (method !== "GET") {
    const origin = init.origin === undefined ? `https://${host}` : init.origin;
    if (origin !== null) headers["Origin"] = origin;
  }
  return app.request(
    `http://${host}/api/ops/v1${path}`,
    {
      method,
      headers,
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    },
    runtime,
  );
}

/** `Cookie` 头的值：`__Host-sigla_ops` 会话（`Secure` / `Path=/` / `SameSite=Strict` 由认证端点下发时声明）。 */
export function sessionCookie(token: string): string {
  return `${OPS_SESSION_COOKIE}=${token}`;
}
