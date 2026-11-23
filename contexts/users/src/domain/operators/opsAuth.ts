/**
 * 运营台自建登录的领域契约（ADR-0369 §2 / §3 / §5 / §6）：一次性 OTP、二因子 challenge、会话、TOTP 凭据与恢复码。
 *
 * 表在 SIG-259 建好（`ops_otp_codes` / `ops_login_challenges` / `ops_sessions` / `ops_credentials` /
 * `ops_recovery_codes`），本模块是它们的仓储端口与用例间共享形状；写路径在
 * `infrastructure/d1/operators/opsAuthRepository.ts`，用例在 `application/operators/auth/*`。
 */
import type { Operator, OperatorRole, OpsAuditEntry } from "./operator";

/** OTP 10 分钟过期（ADR-0369 §2）。 */
export const OPS_OTP_TTL_MS = 10 * 60 * 1000;
/** 单邮箱 60 秒内不重复发码（应用层节流，票面要求 ≥ 60 秒）。 */
export const OPS_OTP_RESEND_INTERVAL_MS = 60 * 1000;
/** 单码最多 5 次尝试，到上限即作废。 */
export const OPS_OTP_MAX_ATTEMPTS = 5;
/** 第一因子通过后的单次 challenge：5 分钟。 */
export const OPS_CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const OPS_CHALLENGE_MAX_ATTEMPTS = 5;
/** 运营台会话 12 小时绝对过期，不滑动续期（ADR-0369 §3）。 */
export const OPS_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
/** Cookie 名带 `__Host-` 前缀：强制 Secure + Path=/ + 无 Domain（ADR-0369 §3）。 */
export const OPS_SESSION_COOKIE = "__Host-sigla_ops";
/** 注册 TOTP 时一次性下发的恢复码条数（ADR-0369 §6）。 */
export const OPS_RECOVERY_CODE_COUNT = 8;
/**
 * 单 IP 每 10 分钟窗口的 `otp/start` 上限（ADR-0369 §8，SIG-263）：计数落 D1，跨请求 / 跨 isolate 一致。
 * 不用 Cloudflare 边缘 Rate Limiting Rules——Free plan 的 `http_ratelimit` 只有 1 条，已被 webhook 规则占用。
 */
export const OPS_OTP_START_PER_IP_LIMIT = 5;
/** `otp/start` 的固定窗口长度（10 分钟）。 */
export const OPS_OTP_START_WINDOW_MS = 10 * 60 * 1000;

export interface OpsOtpRecord {
  readonly email: string;
  readonly codeHash: string;
  readonly attempts: number;
  readonly expiresAt: string;
  readonly createdAt: string;
}

export interface OpsChallengeRecord {
  readonly challengeId: string;
  readonly operatorId: string;
  readonly challengeHash: string;
  readonly attempts: number;
  readonly expiresAt: string;
  readonly createdAt: string;
}

export interface OpsSessionRecord {
  readonly tokenHash: string;
  readonly operatorId: string;
  readonly createdAt: string;
  readonly expiresAt: string;
  readonly userAgent: string | null;
  /** 第二因子完成时刻（TOTP / 恢复码 / 注册确认）；NULL = 单因子会话，业务 API 一律 403（ADR-0369 §2 / §4）。 */
  readonly totpVerifiedAt: string | null;
}

export interface OpsCredentialRecord {
  readonly operatorId: string;
  readonly secretCiphertext: string;
  /** NULL = 注册未完成，不能用于登录。 */
  readonly confirmedAt: string | null;
  readonly createdAt: string;
}

/** 认证仓储（五张表的唯一写路径）。所有清理都在写语句里做，调用方不需要单独的事务。 */
export interface OpsAuthRepository {
  findOtp(email: string): Promise<OpsOtpRecord | null>;
  /** 覆盖同一邮箱的旧码（单邮箱同时只有一个有效码）。 */
  saveOtp(record: OpsOtpRecord): Promise<void>;
  /** 原子消费：码匹配才删行，返回是否真的消费到（并发双击只成功一次）。 */
  consumeOtp(email: string, codeHash: string): Promise<boolean>;
  /** 记一次失败尝试；到上限自动删行。 */
  recordOtpFailure(email: string): Promise<void>;
  deleteOtp(email: string): Promise<void>;

  createChallenge(record: OpsChallengeRecord): Promise<void>;
  findChallenge(challengeHash: string): Promise<OpsChallengeRecord | null>;
  recordChallengeFailure(challengeId: string): Promise<void>;
  deleteChallenge(challengeId: string): Promise<void>;

  createSession(record: OpsSessionRecord): Promise<void>;
  findSession(tokenHash: string): Promise<OpsSessionRecord | null>;
  deleteSession(tokenHash: string): Promise<void>;
  /** 会话补记第二因子完成时刻（注册确认也走这条，不重签 cookie）。 */
  markSessionTotpVerified(tokenHash: string, verifiedAt: string): Promise<void>;

  findCredential(operatorId: string): Promise<OpsCredentialRecord | null>;
  /** 注册发起：整行替换（重注册覆盖旧 secret），`confirmed_at` 回到 NULL。 */
  saveCredential(record: OpsCredentialRecord): Promise<void>;
  /** 首次用 TOTP 码确认；只有仍未确认时落笔，返回是否落笔。 */
  confirmCredential(operatorId: string, confirmedAt: string): Promise<boolean>;

  /** 覆盖该运营人员未使用的恢复码（确认注册时一次性下发 8 条）。 */
  replaceRecoveryCodes(
    operatorId: string,
    codeHashes: readonly string[],
    createdAt: string,
  ): Promise<void>;
  /** 登录消耗一条：原子置 `used_at`，返回是否消耗到（复用 / 伪造一律 false）。 */
  consumeRecoveryCode(operatorId: string, codeHash: string, usedAt: string): Promise<boolean>;

  /** 重置 TOTP：删凭据 + 作废未用恢复码 + 吊销该运营人员的全部会话 + 写审计，同一批落笔。 */
  resetTotp(operatorId: string, revokedAt: string, audit: OpsAuditEntry): Promise<void>;

  /**
   * `otp/start` 的单 IP 固定窗口计数（ADR-0369 §8）：窗口内累计到 `limit` 后返回 false。
   * `bucket` 是 IP 的 SHA-256（不落明文 IP）；同一批次顺手清掉旧窗口的行，表不随 IP 数无限增长。
   */
  recordOtpStart(bucket: string, windowStart: string, limit: number): Promise<boolean>;
}

/** 会话解析结果：无效 401 / 人停用 403 / 可用（`mfaVerified` = 这条会话已完成第二因子）。 */
export type OpsSessionResolution =
  | {
      readonly kind: "active";
      readonly operator: Operator;
      readonly totpEnrolled: boolean;
      readonly mfaVerified: boolean;
    }
  | { readonly kind: "unauthorized" }
  | { readonly kind: "denied" };

/** 登录成功后给壳的身份（`auth/me` 再加 `network`，那是主机名事实、由 Worker 补）。 */
export interface OpsSessionView {
  readonly operatorId: string;
  readonly displayName: string;
  readonly email: string;
  readonly role: OperatorRole;
  readonly totpEnrolled: boolean;
}
