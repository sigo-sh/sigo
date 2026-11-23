/**
 * 运营台会话（ADR-0369 §3）：43 位不透明 token、DB 只存 SHA-256、12 小时绝对过期、登出即删行。
 * 每请求按 token 查 `ops_sessions`，再查运营人员目录：无效 401，人不存在 / 停用 403。
 *
 * 会话同时记「第二因子完成时刻」（`totp_verified_at`）：单因子会话（未注册 TOTP 的首次登录）
 * 只能访问 `/auth/*`，业务 API 由 `opsAccess` 一律 403（ADR-0369 §2 / §4）。
 */
import type { Operator } from "../../../domain/operators/operator";
import {
  OPS_SESSION_TTL_MS,
  type OpsSessionResolution,
  type OpsSessionView,
} from "../../../domain/operators/opsAuth";
import { nowMsOf, type OpsAuthDependencies } from "./opsAuthDependencies";

/** 会话 / challenge token 形状（43 位 base64url）；长度不符不查库，直接当未登录。 */
export const OPS_SESSION_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export interface IssuedOpsSession {
  readonly token: string;
  readonly expiresAt: string;
}

/** 签发一条会话：token 只在这里出现一次，库里只有 hash。`totpVerifiedAt` 为 NULL = 单因子会话。 */
export async function issueOpsSession(
  deps: OpsAuthDependencies,
  operatorId: string,
  userAgent: string | null,
  totpVerifiedAt: string | null,
): Promise<IssuedOpsSession> {
  const token = deps.credentials.randomToken();
  const expiresAt = new Date(nowMsOf(deps) + OPS_SESSION_TTL_MS).toISOString();
  await deps.auth.createSession({
    tokenHash: await deps.credentials.hash(token),
    operatorId,
    createdAt: deps.now,
    expiresAt,
    userAgent: userAgent === null ? null : userAgent.slice(0, 512),
    totpVerifiedAt,
  });
  return { token, expiresAt };
}

/**
 * 给当前会话补记第二因子完成时刻：TOTP 注册确认本身就是一次第二因子验证，
 * 不重签 cookie，只把这条会话从单因子升成可用（SIG-258 review P0-2）。
 */
export async function markOpsSessionTotpVerified(
  deps: OpsAuthDependencies,
  token: string | null,
  verifiedAt: string,
): Promise<void> {
  if (token === null || !OPS_SESSION_TOKEN_PATTERN.test(token)) return;
  await deps.auth.markSessionTotpVerified(await deps.credentials.hash(token), verifiedAt);
}

/** 解析会话：形状不对 / 查无此 token → unauthorized；过期顺带删行；人停用 → denied。 */
export async function resolveOpsSession(
  deps: OpsAuthDependencies,
  token: string | null,
): Promise<OpsSessionResolution> {
  if (token === null || !OPS_SESSION_TOKEN_PATTERN.test(token)) return { kind: "unauthorized" };
  const tokenHash = await deps.credentials.hash(token);
  const session = await deps.auth.findSession(tokenHash);
  if (session === null) return { kind: "unauthorized" };
  if (Date.parse(session.expiresAt) <= nowMsOf(deps)) {
    await deps.auth.deleteSession(tokenHash);
    return { kind: "unauthorized" };
  }
  const operator = await deps.directory.findById(session.operatorId);
  if (operator === null || operator.status !== "active") return { kind: "denied" };
  const credential = await deps.auth.findCredential(operator.operatorId);
  return {
    kind: "active",
    operator,
    totpEnrolled: credential !== null && credential.confirmedAt !== null,
    mfaVerified: session.totpVerifiedAt !== null,
  };
}

/** 登出：删行即失效；未知 / 已过期的 token 也成功（幂等）。 */
export async function revokeOpsSession(
  deps: OpsAuthDependencies,
  token: string | null,
): Promise<void> {
  if (token === null || !OPS_SESSION_TOKEN_PATTERN.test(token)) return;
  await deps.auth.deleteSession(await deps.credentials.hash(token));
}

/** `auth/me` 的身份面（`network` 由 Worker 按主机名补，属于部署事实）。 */
export function opsSessionView(operator: Operator, totpEnrolled: boolean): OpsSessionView {
  return {
    operatorId: operator.operatorId,
    displayName: operator.displayName,
    email: operator.email,
    role: operator.role,
    totpEnrolled,
  };
}
