/**
 * 运营台认证端点（ADR-0369 §2–§8，SIG-260）：挂在 `/api/ops/v1/auth`，与现有运营路由同一个 `OPS_HOSTNAME` 门 +
 * 同一套非 GET `Origin` 门（认证端点也靠 cookie 改状态），但不跑会话门（`opsAccess`）——登录前必须能打。
 * 会话由 `__Host-sigla_ops` cookie 自证。
 *
 * 密钥 fail closed：`TURNSTILE_SECRET` 缺 = `otp/start` 503；`OPS_CREDENTIAL_KEY` 缺 / 非 32 字节 = TOTP 端点 503；
 * `RESEND_API_KEY` 缺只在非 local 环境 503（本地走终端打印适配器，不提供绕过开关）。
 */
import { Hono, type Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";

import {
  completeOpsRecoveryLogin,
  completeOpsTotpLogin,
  confirmOpsTotpEnrollment,
  consumeOpsOtpStartQuota,
  createConsoleMailSender,
  createResendMailSender,
  decodeOpsCredentialKey,
  markOpsSessionTotpVerified,
  OPS_SESSION_COOKIE,
  OPS_SESSION_TTL_MS,
  opsSessionView,
  resetOperatorTotp,
  resolveOpsSession,
  revokeOpsSession,
  startOpsOtp,
  startOpsTotpEnrollment,
  verifyOpsOtp,
  type MailSender,
  type OpsLoginResult,
} from "@sigla/users/server";

import type { ServerEnv } from "../../bindings";
import { json } from "../../http";
import { opsAuthDependencies } from "../../middleware/opsAuthDependencies";
import { opsHostname } from "../../middleware/opsHostname";
import { opsOriginGate } from "../../middleware/opsOrigin";
import { verifyTurnstile } from "../../platform/turnstile";
import { readUserBody, userMethodGate } from "../users/userHttp";
import { opsErrorResponse, opsNoteSchema } from "./opsHttp";

const OPS_MAINNET_HOST = "ops.sigla.pro";

export const opsAuthRoutes = new Hono<ServerEnv>();

opsAuthRoutes.use("*", opsHostname);
opsAuthRoutes.use("*", opsOriginGate);
opsAuthRoutes.onError(opsErrorResponse);

/** TOTP 相关端点的密钥门：未配置 / 不是 32 字节 → 503（fail closed，不回退明文）。 */
function opsCredentialKey(c: Context<ServerEnv>): Uint8Array<ArrayBuffer> {
  const key = decodeOpsCredentialKey(c.env.OPS_CREDENTIAL_KEY ?? "");
  if (key === null) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return key;
}

/**
 * 发信适配器：配了 Resend 就用 Resend；`SIGLA_ENV=local` 用终端打印；其余情况 503，绝不静默不发信。
 * 本地打印走同一条 MailSender 端口（验证码生成 / 校验路径不变）。
 *
 * 实际出站放进 `waitUntil`（ADR-0369 §8 防枚举）：账号存在与否的响应耗时因此一致，
 * 发信失败只留日志，不回给客户端。
 */
function opsMailSender(c: Context<ServerEnv>): MailSender {
  const apiKey = c.env.RESEND_API_KEY;
  const from = c.env.OPS_MAIL_FROM;
  let inner: MailSender;
  if (apiKey && from) inner = createResendMailSender({ apiKey, from });
  else if (c.env.SIGLA_ENV === "local")
    inner = createConsoleMailSender((line) => {
      console.info(line);
    });
  else throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  return {
    send(mail) {
      const task = inner.send(mail).catch((error: unknown) => {
        // 运维靠日志排查 Resend；发信状态不可被探测。
        console.warn("[ops-auth] otp mail failed", error);
      });
      try {
        c.executionCtx.waitUntil(task);
      } catch {
        // 测试 / 非 Worker 宿主没有 executionCtx：任务照常跑完，不阻塞响应。
      }
      return Promise.resolve();
    },
  };
}

/** 会话端点的门：无 / 过期 → 401；目录无人或停用 → 403 `OPERATOR_DENIED`（目录每请求现查，不缓存）。 */
async function requireOpsSession(c: Context<ServerEnv>) {
  const token = getCookie(c, OPS_SESSION_COOKIE) ?? null;
  const resolution = await resolveOpsSession(opsAuthDependencies(c), token);
  if (resolution.kind === "unauthorized") throw new HTTPException(401, { message: "UNAUTHORIZED" });
  if (resolution.kind === "denied") throw new HTTPException(403, { message: "OPERATOR_DENIED" });
  return resolution;
}

function sessionCookie(c: Context<ServerEnv>, token: string): void {
  setCookie(c, OPS_SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: "Strict",
    path: "/",
    maxAge: Math.floor(OPS_SESSION_TTL_MS / 1000),
  });
}

function clearSessionCookie(c: Context<ServerEnv>): void {
  setCookie(c, OPS_SESSION_COOKIE, "", {
    httpOnly: true,
    secure: true,
    sameSite: "Strict",
    path: "/",
    maxAge: 0,
  });
}

/** 登录成功的响应形状（票面 `{ operator, role }`）；身份细节用于壳直接上屏。 */
function loginBody(result: Extract<OpsLoginResult, { kind: "session" }>) {
  return {
    operator: {
      operatorId: result.operator.operatorId,
      displayName: result.operator.displayName,
      email: result.operator.email,
      role: result.operator.role,
    },
    role: result.operator.role,
  };
}

const otpStartBody = z.strictObject({
  email: z.string().trim().min(3).max(254),
  turnstileToken: z.string().trim().min(1).max(2048),
});
const otpVerifyBody = z.strictObject({
  email: z.string().trim().min(3).max(254),
  code: z.string().trim().min(1).max(32),
});
const challengeBody = z.strictObject({
  challenge: z.string().trim().min(1).max(128),
  code: z.string().trim().min(1).max(64),
});

/** 发起 OTP。发信 / 节流 / 账号不存在都回 `{ ok: true }`（防枚举）。 */
opsAuthRoutes.all("/otp/start", userMethodGate("POST"), async (c) => {
  const { email, turnstileToken } = await readUserBody(c, otpStartBody);
  const turnstileSecret = c.env.TURNSTILE_SECRET;
  if (!turnstileSecret) throw new HTTPException(503, { message: "SERVICE_UNAVAILABLE" });
  const clientIp = c.req.header("cf-connecting-ip") ?? null;
  // 单 IP 每 10 分钟 5 次（ADR-0369 §8）：计数在 D1，跨 isolate 一致；先挡再打 Turnstile。
  const deps = opsAuthDependencies(c);
  if (!(await consumeOpsOtpStartQuota(deps, clientIp)))
    throw new HTTPException(429, { message: "TOO_MANY_REQUESTS" });
  if (
    !(await verifyTurnstile({
      secret: turnstileSecret,
      token: turnstileToken,
      remoteIp: clientIp,
    }))
  )
    return c.json({ error: "TURNSTILE_FAILED" }, 403);
  await startOpsOtp(deps, opsMailSender(c), { email });
  return c.json({ ok: true });
});

/** 校验 OTP：换 5 分钟单次 challenge；错误 / 过期 / 超次 / 无人一律 401 同一个码。 */
opsAuthRoutes.all("/otp/verify", userMethodGate("POST"), async (c) => {
  const { email, code } = await readUserBody(c, otpVerifyBody);
  const result = await verifyOpsOtp(opsAuthDependencies(c), { email, code });
  if (result.kind === "invalid") return c.json({ error: "OTP_INVALID" }, 401);
  return c.json({ challenge: result.challenge, expiresAt: result.expiresAt });
});

/** 第二因子 TOTP：成功后 Set-Cookie 建会话。 */
opsAuthRoutes.all("/totp", userMethodGate("POST"), async (c) => {
  const { challenge, code } = await readUserBody(c, challengeBody);
  const key = opsCredentialKey(c);
  const result = await completeOpsTotpLogin(opsAuthDependencies(c), key, {
    challenge,
    code,
    userAgent: c.req.header("user-agent") ?? null,
  });
  if (result.kind === "denied") return c.json({ error: "OPERATOR_DENIED" }, 403);
  if (result.kind === "unauthorized") return c.json({ error: "TOTP_INVALID" }, 401);
  sessionCookie(c, result.token);
  return c.json(loginBody(result));
});

/** 恢复码登录：消耗一条；同一 challenge 的失败也按次计数。 */
opsAuthRoutes.all("/recovery", userMethodGate("POST"), async (c) => {
  const { challenge, code } = await readUserBody(c, challengeBody);
  const result = await completeOpsRecoveryLogin(opsAuthDependencies(c), {
    challenge,
    code,
    userAgent: c.req.header("user-agent") ?? null,
  });
  if (result.kind === "denied") return c.json({ error: "OPERATOR_DENIED" }, 403);
  if (result.kind === "unauthorized") return c.json({ error: "RECOVERY_INVALID" }, 401);
  sessionCookie(c, result.token);
  return c.json(loginBody(result));
});

/** 发起 TOTP 注册（需会话）：secret / otpauth URL 只在本响应出现一次。 */
opsAuthRoutes.all("/totp/enroll/start", userMethodGate("POST"), async (c) => {
  const key = opsCredentialKey(c);
  const { operator } = await requireOpsSession(c);
  const { otpauthUrl, secret } = await startOpsTotpEnrollment(
    opsAuthDependencies(c),
    operator,
    key,
  );
  return c.json({ otpauthUrl, secret });
});

/** 确认 TOTP 注册：码验过才置 confirmed；8 个恢复码只此一次明文。当前会话同时升成双因子。 */
opsAuthRoutes.all("/totp/enroll/confirm", userMethodGate("POST"), async (c) => {
  const { code } = await readUserBody(
    c,
    z.strictObject({ code: z.string().trim().min(1).max(32) }),
  );
  const key = opsCredentialKey(c);
  const deps = opsAuthDependencies(c);
  const { operator } = await requireOpsSession(c);
  const result = await confirmOpsTotpEnrollment(deps, operator, key, { code });
  if (result.kind === "not_started") return c.json({ error: "ENROLLMENT_NOT_STARTED" }, 409);
  if (result.kind === "unauthorized") return c.json({ error: "TOTP_INVALID" }, 401);
  // 注册确认就是一次第二因子验证：同一会话不必再登录一次（SIG-258 review P0-2）。
  await markOpsSessionTotpVerified(deps, getCookie(c, OPS_SESSION_COOKIE) ?? null, deps.now);
  return c.json({ recoveryCodes: result.recoveryCodes });
});

/**
 * 重置他人 TOTP（需会话 + 已完成第二因子 + `access_admin`）：删凭据、作废未用恢复码、吊销目标全部会话、
 * 写 `ops_totp_reset`。单因子会话（未完成 TOTP）不能做这个动作——否则被重置者用单因子会话就能继续锁死其他管理员。
 * 票面端点表没单列这条路径，但「`access_admin` 可在 operators 页面重置他人 TOTP」必须有落点。
 * 备注必填（ADR-0283 §7：写动作进 `ops_audit.reason`）。
 */
opsAuthRoutes.all("/totp/reset", userMethodGate("POST"), async (c) => {
  const { operatorId, note } = await readUserBody(
    c,
    z.strictObject({ operatorId: z.string().trim().min(1).max(64), note: opsNoteSchema }),
  );
  const { operator, mfaVerified } = await requireOpsSession(c);
  if (!mfaVerified) return c.json({ error: "TOTP_ENROLLMENT_REQUIRED" }, 403);
  const target = await resetOperatorTotp(opsAuthDependencies(c), operator, operatorId, note);
  return c.json({ operatorId: target.operatorId });
});

/** 登出：删会话行 + 清 cookie；未知 / 过期 token 也 204（幂等）。停用的人仍有会话行时按目录拒 403。 */
opsAuthRoutes.all("/logout", userMethodGate("POST"), async (c) => {
  const deps = opsAuthDependencies(c);
  const token = getCookie(c, OPS_SESSION_COOKIE) ?? null;
  const resolution = await resolveOpsSession(deps, token);
  if (resolution.kind === "denied") return c.json({ error: "OPERATOR_DENIED" }, 403);
  await revokeOpsSession(deps, token);
  clearSessionCookie(c);
  return c.body(null, 204);
});

/** 当前会话身份；`network` 是主机名事实（mainnet 只有 `ops.sigla.pro`）。 */
opsAuthRoutes.all("/me", userMethodGate("GET"), async (c) => {
  const { operator, totpEnrolled } = await requireOpsSession(c);
  const network = new URL(c.req.url).hostname === OPS_MAINNET_HOST ? "mainnet" : "testnet";
  return c.json({ ...opsSessionView(operator, totpEnrolled), network });
});

// 未命中本模块的路径交给后挂的 opsRoutes（Hono 子路由各自匹配）。`json` 仅用于 404 兜底，保持错误体形状。
opsAuthRoutes.notFound((c) => json({ error: "not found" }, 404));
