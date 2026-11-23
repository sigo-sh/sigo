/**
 * 第二因子：TOTP 与恢复码登录（ADR-0369 §2 / §6）。
 *
 * challenge 由 `otp/verify` 签发：5 分钟、单次、只存 hash、绑定 operator。成功即删行；TOTP 错码按次计数
 * （≤ 5）后作废。未注册第二因子的账号（`confirmed_at` 为 NULL / 无凭据）先发**单因子会话**（`totp_verified_at`
 * 为 NULL）：壳据 `auth/me` 的 `totpEnrolled = false` 强制去注册页，服务端 `opsAccess` 对业务 API 一律 403
 * `TOTP_ENROLLMENT_REQUIRED`——首个权限管理员走同一条路（ADR-0369 §6 讨论的引导路径）。
 */
import { OperatorError, type Operator } from "../../../domain/operators/operator";
import {
  OPS_CHALLENGE_MAX_ATTEMPTS,
  type OpsChallengeRecord,
} from "../../../domain/operators/opsAuth";
import {
  decryptOpsSecret,
  normalizeOpsRecoveryCode,
  verifyOpsTotpCode,
} from "../../../domain/operators/opsCredentials";
import { appendAuditBestEffort, nowMsOf, type OpsAuthDependencies } from "./opsAuthDependencies";
import { issueOpsSession, OPS_SESSION_TOKEN_PATTERN } from "./opsSession";

export type OpsLoginResult =
  | {
      readonly kind: "session";
      readonly token: string;
      readonly expiresAt: string;
      readonly operator: Operator;
      readonly totpEnrolled: boolean;
    }
  | { readonly kind: "unauthorized" }
  | { readonly kind: "denied" };

interface OpenedChallenge {
  readonly row: OpsChallengeRecord;
}

/** 打开 challenge：不存在 / 已是最后一次失败 / 过期 → null（过期顺带删行）。 */
async function openChallenge(
  deps: OpsAuthDependencies,
  challenge: string,
): Promise<OpenedChallenge | null> {
  if (!OPS_SESSION_TOKEN_PATTERN.test(challenge)) return null;
  const row = await deps.auth.findChallenge(await deps.credentials.hash(challenge));
  if (row === null) return null;
  if (Date.parse(row.expiresAt) <= nowMsOf(deps)) {
    await deps.auth.deleteChallenge(row.challengeId);
    return null;
  }
  return { row };
}

/** challenge 指向的人必须仍在目录里且 active；否则删 challenge 并 403 / 401。 */
async function challengeOperator(
  deps: OpsAuthDependencies,
  row: OpsChallengeRecord,
): Promise<
  | { readonly kind: "ok"; readonly operator: Operator }
  | { readonly kind: "denied" }
  | { readonly kind: "unauthorized" }
> {
  const operator = await deps.directory.findById(row.operatorId);
  if (operator === null) {
    await deps.auth.deleteChallenge(row.challengeId);
    return { kind: "denied" };
  }
  if (operator.status !== "active") {
    await deps.auth.deleteChallenge(row.challengeId);
    await appendAuditBestEffort(deps, operator, "ops_login_failed", {
      factor: "identity",
      reason: "operator_disabled",
    });
    return { kind: "denied" };
  }
  return { kind: "ok", operator };
}

/** TOTP 登录。`credentialKey` 是解密的 AES-GCM 密钥（路由在未配置时已回 503）。 */
export async function completeOpsTotpLogin(
  deps: OpsAuthDependencies,
  credentialKey: Uint8Array<ArrayBuffer>,
  input: { readonly challenge: string; readonly code: string; readonly userAgent: string | null },
): Promise<OpsLoginResult> {
  const opened = await openChallenge(deps, input.challenge);
  if (opened === null) return { kind: "unauthorized" };
  const resolved = await challengeOperator(deps, opened.row);
  if (resolved.kind !== "ok") return { kind: resolved.kind };
  const operator = resolved.operator;

  const credential = await deps.auth.findCredential(operator.operatorId);
  if (credential === null || credential.confirmedAt === null) {
    // 还没注册第二因子：先发**单因子**会话，壳强制去 /enroll（SIG-262）；业务 API 在 opsAccess 一律 403。
    // 审计里标出来，便于盯「长期不注册」。
    await deps.auth.deleteChallenge(opened.row.challengeId);
    return issueLogin(deps, operator, input.userAgent, null, "otp_only_enrollment_pending");
  }

  let secret: string;
  try {
    secret = await decryptOpsSecret(credential.secretCiphertext, credentialKey);
  } catch {
    await deps.auth.deleteChallenge(opened.row.challengeId);
    await appendAuditBestEffort(deps, operator, "ops_login_failed", {
      factor: "totp",
      reason: "credential_unreadable",
    });
    return { kind: "unauthorized" };
  }
  if (!(await verifyOpsTotpCode(secret, input.code.trim(), nowMsOf(deps)))) {
    await deps.auth.recordChallengeFailure(opened.row.challengeId);
    await appendAuditBestEffort(deps, operator, "ops_login_failed", {
      factor: "totp",
      reason:
        opened.row.attempts + 1 >= OPS_CHALLENGE_MAX_ATTEMPTS ? "too_many_attempts" : "wrong_code",
    });
    return { kind: "unauthorized" };
  }
  await deps.auth.deleteChallenge(opened.row.challengeId);
  return issueLogin(deps, operator, input.userAgent, deps.now, "totp");
}

/** 恢复码登录：challenge 同一套；码原子消耗，复用 / 伪造一律 401。 */
export async function completeOpsRecoveryLogin(
  deps: OpsAuthDependencies,
  input: { readonly challenge: string; readonly code: string; readonly userAgent: string | null },
): Promise<OpsLoginResult> {
  const opened = await openChallenge(deps, input.challenge);
  if (opened === null) return { kind: "unauthorized" };
  const resolved = await challengeOperator(deps, opened.row);
  if (resolved.kind !== "ok") return { kind: resolved.kind };
  const operator = resolved.operator;

  const codeHash = await deps.credentials.hash(normalizeOpsRecoveryCode(input.code));
  const consumed = await deps.auth.consumeRecoveryCode(operator.operatorId, codeHash, deps.now);
  if (!consumed) {
    await deps.auth.recordChallengeFailure(opened.row.challengeId);
    await appendAuditBestEffort(deps, operator, "ops_login_failed", {
      factor: "recovery",
      reason:
        opened.row.attempts + 1 >= OPS_CHALLENGE_MAX_ATTEMPTS ? "too_many_attempts" : "wrong_code",
    });
    return { kind: "unauthorized" };
  }
  await deps.auth.deleteChallenge(opened.row.challengeId);
  await appendAuditBestEffort(deps, operator, "ops_recovery_used", {});
  return issueLogin(deps, operator, input.userAgent, deps.now, "recovery");
}

async function issueLogin(
  deps: OpsAuthDependencies,
  operator: Operator,
  userAgent: string | null,
  totpVerifiedAt: string | null,
  factor: string,
): Promise<OpsLoginResult> {
  const session = await issueOpsSession(deps, operator.operatorId, userAgent, totpVerifiedAt);
  await appendAuditBestEffort(deps, operator, "ops_login_succeeded", {
    factor,
    totpEnrolled: totpVerifiedAt !== null,
  });
  return {
    kind: "session",
    token: session.token,
    expiresAt: session.expiresAt,
    operator,
    totpEnrolled: totpVerifiedAt !== null,
  };
}

/**
 * 只有权限管理员能重置他人 TOTP；不能重置自己（会把自己锁在门外）。
 * 重置同时删凭据、作废未用恢复码、吊销该运营人员的全部会话，`note` 进审计 `reason`。
 */
export async function resetOperatorTotp(
  deps: OpsAuthDependencies,
  actor: Operator,
  targetOperatorId: string,
  note: string,
): Promise<Operator> {
  if (actor.role !== "access_admin") throw new OperatorError("OPERATOR_FORBIDDEN");
  if (actor.operatorId === targetOperatorId) throw new OperatorError("OPERATOR_SELF_CHANGE");
  const target = await deps.directory.findById(targetOperatorId);
  if (target === null) throw new OperatorError("OPERATOR_NOT_FOUND");
  await deps.auth.resetTotp(target.operatorId, deps.now, {
    auditId: deps.credentials.randomId(),
    operatorId: actor.operatorId,
    via: "console",
    action: "ops_totp_reset",
    targetKind: "operator",
    targetId: target.operatorId,
    reason: note,
    detail: { displayName: target.displayName },
    requestId: deps.requestId,
    createdAt: deps.now,
  });
  return target;
}
