/**
 * 第一因子：邮箱 OTP（ADR-0369 §2）。
 *
 * 防枚举：`start` 对「目录里没有 / 已停用 / 正常」三种情况回同一个结果——只落 OTP 行与（可能）发信，
 * 差异不出现在响应里；发信失败也被吞掉，不让探测发信状态。`verify` 只有 active 运营人员能换到 challenge。
 */
import type { MailSender } from "../../../domain/operators/mailSender";
import { normalizeOperatorEmail, type Operator } from "../../../domain/operators/operator";
import {
  OPS_CHALLENGE_TTL_MS,
  OPS_OTP_RESEND_INTERVAL_MS,
  OPS_OTP_START_PER_IP_LIMIT,
  OPS_OTP_START_WINDOW_MS,
  OPS_OTP_TTL_MS,
} from "../../../domain/operators/opsAuth";
import { randomOpsOtpCode } from "../../../domain/operators/opsCredentials";
import { appendAuditBestEffort, nowMsOf, type OpsAuthDependencies } from "./opsAuthDependencies";

/** 发码结果对调用方没有分支：防枚举要求所有情况一个形状。 */
export interface StartOpsOtpResult {
  readonly kind: "ok";
}

/**
 * `otp/start` 的单 IP 限流（ADR-0369 §8）：10 分钟固定窗口，计数落 D1（跨 isolate）。
 *
 * 没有 `CF-Connecting-IP`（本地 dev / 测试）时不建桶、直接放行——线上 Worker 恒有该头，
 * 不会因此开出绕过路径。
 */
export async function consumeOpsOtpStartQuota(
  deps: OpsAuthDependencies,
  clientIp: string | null,
): Promise<boolean> {
  if (clientIp === null || clientIp.trim() === "") return true;
  const bucket = await deps.credentials.hash(`ops-otp-start:ip:${clientIp.trim()}`);
  const nowMs = nowMsOf(deps);
  // 固定窗口：按窗口长度对齐到窗口起点（整数取模，不引入浮点除法）。
  const windowStart = new Date(nowMs - (nowMs % OPS_OTP_START_WINDOW_MS)).toISOString();
  const allowed = await deps.auth.recordOtpStart(bucket, windowStart, OPS_OTP_START_PER_IP_LIMIT);
  // 命中留结构化日志（排障用，runbook「限流命中排查」）：只打桶的前 12 位，不落明文 IP。
  if (!allowed) console.warn("[ops-auth] otp/start rate limited", bucket.slice(0, 12), windowStart);
  return allowed;
}

/**
 * 发起 OTP：同一邮箱 60 秒内重复发起不再发信（旧码继续有效），返回与正常发码相同的 200 形状。
 * 目录里没有 / 已停用的邮箱仍落 OTP 行（表无外键，ADR-0369 §2 的等价路径），只是不发信。
 */
export async function startOpsOtp(
  deps: OpsAuthDependencies,
  mail: MailSender,
  input: { readonly email: string },
): Promise<StartOpsOtpResult> {
  const email = normalizeOperatorEmail(input.email);
  const nowMs = nowMsOf(deps);
  const existing = await deps.auth.findOtp(email);
  if (existing !== null && nowMs - Date.parse(existing.createdAt) < OPS_OTP_RESEND_INTERVAL_MS)
    return { kind: "ok" };

  const code = randomOpsOtpCode();
  await deps.auth.saveOtp({
    email,
    codeHash: await deps.credentials.hash(code),
    attempts: 0,
    createdAt: deps.now,
    expiresAt: new Date(nowMs + OPS_OTP_TTL_MS).toISOString(),
  });

  const operator = await activateOperator(deps, email);
  if (operator === null) return { kind: "ok" };
  try {
    await mail.send({
      to: operator.email,
      subject: "Your Sigla Ops sign-in code",
      text: [
        `Your Sigla Ops verification code is ${code}.`,
        "",
        "It expires in 10 minutes and can be used once.",
        "If you did not try to sign in, ignore this message.",
      ].join("\n"),
    });
  } catch (error) {
    // 发信失败不回给客户端（防探测发信状态）；运维靠日志排查 Resend。
    console.warn("[ops-auth] otp mail failed", error);
  }
  return { kind: "ok" };
}

export type VerifyOpsOtpResult =
  | { readonly kind: "challenge"; readonly challenge: string; readonly expiresAt: string }
  | { readonly kind: "invalid" };

/** 校验 OTP：错误 / 过期 / 超次 / 目录无此人或停用，一律 `invalid`（错误体只有一个码）。 */
export async function verifyOpsOtp(
  deps: OpsAuthDependencies,
  input: { readonly email: string; readonly code: string },
): Promise<VerifyOpsOtpResult> {
  const email = normalizeOperatorEmail(input.email);
  const nowMs = nowMsOf(deps);
  const otp = await deps.auth.findOtp(email);
  if (otp === null) return { kind: "invalid" };
  if (Date.parse(otp.expiresAt) <= nowMs) {
    await deps.auth.deleteOtp(email);
    return { kind: "invalid" };
  }
  const operator = await activateOperator(deps, email);
  const codeHash = await deps.credentials.hash(input.code.trim());
  if (codeHash !== otp.codeHash) {
    await deps.auth.recordOtpFailure(email);
    await appendAuditBestEffort(deps, operator, "ops_login_failed", {
      factor: "otp",
      reason: "wrong_code",
    });
    return { kind: "invalid" };
  }
  const consumed = await deps.auth.consumeOtp(email, codeHash);
  if (!consumed) return { kind: "invalid" };
  if (operator === null) return { kind: "invalid" };

  const challenge = deps.credentials.randomToken();
  const expiresAt = new Date(nowMs + OPS_CHALLENGE_TTL_MS).toISOString();
  await deps.auth.createChallenge({
    challengeId: deps.credentials.randomId(),
    operatorId: operator.operatorId,
    challengeHash: await deps.credentials.hash(challenge),
    attempts: 0,
    expiresAt,
    createdAt: deps.now,
  });
  return { kind: "challenge", challenge, expiresAt };
}

/** 目录里找 active 的运营人员；没有 / 停用都是 null，调用方不得据此改变外部行为。 */
async function activateOperator(
  deps: OpsAuthDependencies,
  email: string,
): Promise<Operator | null> {
  const operator = await deps.directory.findByEmail(email);
  return operator !== null && operator.status === "active" ? operator : null;
}
