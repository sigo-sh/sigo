/**
 * 运营台认证仓储（ADR-0369 §2 / §3 / §5 / §6）：五张认证表的唯一写路径。
 * 一次性语义全在 SQL 里：OTP / 恢复码用「匹配才删 / 才置位」，并发双击只成功一次；失败计数到上限自动删行。
 */
import type { OpsAuditEntry } from "../../../domain/operators/operator";
import {
  OPS_CHALLENGE_MAX_ATTEMPTS,
  OPS_OTP_MAX_ATTEMPTS,
  type OpsAuthRepository,
  type OpsChallengeRecord,
  type OpsCredentialRecord,
  type OpsOtpRecord,
  type OpsSessionRecord,
} from "../../../domain/operators/opsAuth";
import type { UserD1Session } from "../d1.types";

interface OtpRow {
  email: string;
  code_hash: string;
  attempts: number;
  expires_at: string;
  created_at: string;
}

interface ChallengeRow {
  challenge_id: string;
  operator_id: string;
  challenge_hash: string;
  attempts: number;
  expires_at: string;
  created_at: string;
}

interface SessionRow {
  token_hash: string;
  operator_id: string;
  created_at: string;
  expires_at: string;
  user_agent: string | null;
  totp_verified_at: string | null;
}

interface CredentialRow {
  operator_id: string;
  secret_ciphertext: string;
  confirmed_at: string | null;
  created_at: string;
}

function otpOf(row: OtpRow): OpsOtpRecord {
  return {
    email: row.email,
    codeHash: row.code_hash,
    attempts: row.attempts,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

function challengeOf(row: ChallengeRow): OpsChallengeRecord {
  return {
    challengeId: row.challenge_id,
    operatorId: row.operator_id,
    challengeHash: row.challenge_hash,
    attempts: row.attempts,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
  };
}

function sessionOf(row: SessionRow): OpsSessionRecord {
  return {
    tokenHash: row.token_hash,
    operatorId: row.operator_id,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    userAgent: row.user_agent,
    totpVerifiedAt: row.totp_verified_at,
  };
}

function credentialOf(row: CredentialRow): OpsCredentialRecord {
  return {
    operatorId: row.operator_id,
    secretCiphertext: row.secret_ciphertext,
    confirmedAt: row.confirmed_at,
    createdAt: row.created_at,
  };
}

function insertAudit(db: UserD1Session, entry: OpsAuditEntry) {
  return db
    .prepare(
      `INSERT INTO ops_audit(audit_id,operator_id,via,action,target_kind,target_id,reason,detail_json,request_id,created_at)
       VALUES(?,?,?,?,?,?,?,?,?,?)`,
    )
    .bind(
      entry.auditId,
      entry.operatorId,
      entry.via,
      entry.action,
      entry.targetKind,
      entry.targetId,
      entry.reason,
      JSON.stringify(entry.detail),
      entry.requestId,
      entry.createdAt,
    );
}

export function createD1OpsAuthRepository(db: UserD1Session): OpsAuthRepository {
  return {
    async findOtp(email) {
      const row = await db
        .prepare(
          "SELECT email,code_hash,attempts,expires_at,created_at FROM ops_otp_codes WHERE email=?",
        )
        .bind(email)
        .first<OtpRow>();
      return row === null ? null : otpOf(row);
    },
    async saveOtp(record) {
      await db
        .prepare(
          `INSERT INTO ops_otp_codes(email,code_hash,attempts,expires_at,created_at) VALUES(?,?,0,?,?)
           ON CONFLICT(email) DO UPDATE SET code_hash=excluded.code_hash,attempts=0,
             expires_at=excluded.expires_at,created_at=excluded.created_at`,
        )
        .bind(record.email, record.codeHash, record.expiresAt, record.createdAt)
        .run();
    },
    async consumeOtp(email, codeHash) {
      const result = await db
        .prepare("DELETE FROM ops_otp_codes WHERE email=? AND code_hash=?")
        .bind(email, codeHash)
        .run();
      return result.meta.changes === 1;
    },
    async recordOtpFailure(email) {
      await db.batch([
        db
          .prepare(
            `UPDATE ops_otp_codes SET attempts=attempts+1
             WHERE email=? AND attempts<${OPS_OTP_MAX_ATTEMPTS}`,
          )
          .bind(email),
        db
          .prepare(`DELETE FROM ops_otp_codes WHERE email=? AND attempts>=${OPS_OTP_MAX_ATTEMPTS}`)
          .bind(email),
      ]);
    },
    async deleteOtp(email) {
      await db.prepare("DELETE FROM ops_otp_codes WHERE email=?").bind(email).run();
    },

    async createChallenge(record) {
      await db
        .prepare(
          `INSERT INTO ops_login_challenges(challenge_id,operator_id,kind,challenge_hash,attempts,expires_at,created_at)
           VALUES(?,?,'totp',?,0,?,?)`,
        )
        .bind(
          record.challengeId,
          record.operatorId,
          record.challengeHash,
          record.expiresAt,
          record.createdAt,
        )
        .run();
    },
    async findChallenge(challengeHash) {
      const row = await db
        .prepare(
          `SELECT challenge_id,operator_id,challenge_hash,attempts,expires_at,created_at
           FROM ops_login_challenges WHERE challenge_hash=?`,
        )
        .bind(challengeHash)
        .first<ChallengeRow>();
      return row === null ? null : challengeOf(row);
    },
    async recordChallengeFailure(challengeId) {
      await db.batch([
        db
          .prepare(
            `UPDATE ops_login_challenges SET attempts=attempts+1
             WHERE challenge_id=? AND attempts<${OPS_CHALLENGE_MAX_ATTEMPTS}`,
          )
          .bind(challengeId),
        db
          .prepare(
            `DELETE FROM ops_login_challenges WHERE challenge_id=? AND attempts>=${OPS_CHALLENGE_MAX_ATTEMPTS}`,
          )
          .bind(challengeId),
      ]);
    },
    async deleteChallenge(challengeId) {
      await db
        .prepare("DELETE FROM ops_login_challenges WHERE challenge_id=?")
        .bind(challengeId)
        .run();
    },

    async createSession(record) {
      await db
        .prepare(
          "INSERT INTO ops_sessions(token_hash,operator_id,created_at,expires_at,user_agent,totp_verified_at) VALUES(?,?,?,?,?,?)",
        )
        .bind(
          record.tokenHash,
          record.operatorId,
          record.createdAt,
          record.expiresAt,
          record.userAgent,
          record.totpVerifiedAt,
        )
        .run();
    },
    async findSession(tokenHash) {
      const row = await db
        .prepare(
          "SELECT token_hash,operator_id,created_at,expires_at,user_agent,totp_verified_at FROM ops_sessions WHERE token_hash=?",
        )
        .bind(tokenHash)
        .first<SessionRow>();
      return row === null ? null : sessionOf(row);
    },
    async deleteSession(tokenHash) {
      await db.prepare("DELETE FROM ops_sessions WHERE token_hash=?").bind(tokenHash).run();
    },
    async markSessionTotpVerified(tokenHash, verifiedAt) {
      await db
        .prepare("UPDATE ops_sessions SET totp_verified_at=? WHERE token_hash=?")
        .bind(verifiedAt, tokenHash)
        .run();
    },

    async findCredential(operatorId) {
      const row = await db
        .prepare(
          "SELECT operator_id,secret_ciphertext,confirmed_at,created_at FROM ops_credentials WHERE operator_id=?",
        )
        .bind(operatorId)
        .first<CredentialRow>();
      return row === null ? null : credentialOf(row);
    },
    async saveCredential(record) {
      await db
        .prepare(
          `INSERT INTO ops_credentials(operator_id,kind,secret_ciphertext,confirmed_at,created_at)
           VALUES(?,'totp',?,NULL,?)
           ON CONFLICT(operator_id) DO UPDATE SET kind='totp',
             secret_ciphertext=excluded.secret_ciphertext,confirmed_at=NULL,created_at=excluded.created_at`,
        )
        .bind(record.operatorId, record.secretCiphertext, record.createdAt)
        .run();
    },
    async confirmCredential(operatorId, confirmedAt) {
      const result = await db
        .prepare(
          "UPDATE ops_credentials SET confirmed_at=? WHERE operator_id=? AND confirmed_at IS NULL",
        )
        .bind(confirmedAt, operatorId)
        .run();
      return result.meta.changes === 1;
    },

    async replaceRecoveryCodes(operatorId, codeHashes, createdAt) {
      await db.batch([
        db
          .prepare("DELETE FROM ops_recovery_codes WHERE operator_id=? AND used_at IS NULL")
          .bind(operatorId),
        ...codeHashes.map((codeHash) =>
          db
            .prepare(
              "INSERT INTO ops_recovery_codes(code_hash,operator_id,created_at) VALUES(?,?,?)",
            )
            .bind(codeHash, operatorId, createdAt),
        ),
      ]);
    },
    async consumeRecoveryCode(operatorId, codeHash, usedAt) {
      const result = await db
        .prepare(
          `UPDATE ops_recovery_codes SET used_at=?
           WHERE code_hash=? AND operator_id=? AND used_at IS NULL`,
        )
        .bind(usedAt, codeHash, operatorId)
        .run();
      return result.meta.changes === 1;
    },

    async resetTotp(operatorId, revokedAt, audit) {
      await db.batch([
        db.prepare("DELETE FROM ops_credentials WHERE operator_id=?").bind(operatorId),
        db
          .prepare(
            "UPDATE ops_recovery_codes SET used_at=? WHERE operator_id=? AND used_at IS NULL",
          )
          .bind(revokedAt, operatorId),
        // 被重置者手上的会话也一并吊销：原会话已过第二因子，但不该继续代表旧凭据。
        db.prepare("DELETE FROM ops_sessions WHERE operator_id=?").bind(operatorId),
        insertAudit(db, audit),
      ]);
    },

    async recordOtpStart(bucket, windowStart, limit) {
      // 固定窗口累加：换窗时计数归 1（同一 bucket 行永远只有一行）；RETURNING 拿累加后的值做判定。
      // 同批删掉一天前的窗口行：bucket 只按 IP 哈希分，行数因此只与最近活跃 IP 数同阶。
      const cutoff = new Date(Date.parse(windowStart) - 24 * 60 * 60 * 1000).toISOString();
      const [upsert] = await db.batch([
        db
          .prepare(
            `INSERT INTO ops_auth_throttle(bucket,window_start,hits) VALUES(?,?,1)
             ON CONFLICT(bucket) DO UPDATE SET
               hits=CASE WHEN ops_auth_throttle.window_start=excluded.window_start
                 THEN ops_auth_throttle.hits+1 ELSE 1 END,
               window_start=excluded.window_start
             RETURNING hits`,
          )
          .bind(bucket, windowStart),
        db.prepare("DELETE FROM ops_auth_throttle WHERE window_start<?").bind(cutoff),
      ]);
      const hits = (upsert?.results?.[0] as { hits?: number } | undefined)?.hits;
      // 拿不到计数时按已超限处理（fail closed）：限流计数不可用不该变成无限放行。
      return typeof hits === "number" && hits <= limit;
    },
  };
}
