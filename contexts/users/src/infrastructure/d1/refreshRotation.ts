import type { RefreshOutcome, SessionRotation } from "../../domain/userRepository";
import type { UserD1Session, UserSqlStatement } from "./d1.types";

interface RotatedRow {
  user_id: string;
  access_expires_at: string;
  expires_at: string;
}

/** 会话仍活着：未结束、未到期。 */
const LIVE = "ended_at IS NULL AND expires_at>?";
/** 会话到期：mobile 顺延到绑定的 idleExpiresAt；SET 里的列引用读的是更新前的值。 */
const SLID_EXPIRY = "CASE client WHEN 'mobile' THEN ? ELSE expires_at END";
/** 命中退役 refresh 的会话；退役超过保留期的不算（按不认识处理，见 `retiredSince`）。 */
const RETIRED_SESSION =
  "session_id=(SELECT session_id FROM user_session_retired_refresh_tokens WHERE refresh_token_hash=? AND retired_at>?)";

type StatementBuilder = (db: UserD1Session, rotation: SessionRotation) => UserSqlStatement;

/** 1. 被盗：「上一个」在宽限起点及之前被换掉，或命中保留期内的退役 refresh ⇒ 结束会话、记 `compromised`。 */
const endCompromised: StatementBuilder = (db, r) =>
  db
    .prepare(
      `UPDATE user_sessions SET ended_at=?,end_reason='compromised' WHERE ${LIVE} AND (
        (previous_refresh_token_hash=? AND refresh_rotated_at<=?) OR ${RETIRED_SESSION})`,
    )
    .bind(r.now, r.now, r.refreshTokenHash, r.reuseGraceSince, r.refreshTokenHash, r.retiredSince);

/** 2a. 宽限：客户端没收到的那枚当前 refresh 退役。 */
const retireUndelivered: StatementBuilder = (db, r) =>
  db
    .prepare(
      `INSERT INTO user_session_retired_refresh_tokens(refresh_token_hash,session_id,retired_at)
      SELECT refresh_token_hash,session_id,? FROM user_sessions
      WHERE previous_refresh_token_hash=? AND refresh_rotated_at>? AND ${LIVE}`,
    )
    .bind(r.now, r.refreshTokenHash, r.reuseGraceSince, r.now);

/** 2b. 宽限：再签一对；「上一个」与换掉时刻不动，窗口仍从原轮换起算。access 寿命不超过（顺延后的）会话到期。 */
const reissueInGrace: StatementBuilder = (db, r) =>
  db
    .prepare(
      `UPDATE user_sessions SET access_token_hash=?,expires_at=${SLID_EXPIRY},
      access_expires_at=MIN(?,${SLID_EXPIRY}),refresh_token_hash=?,last_seen_at=?
      WHERE previous_refresh_token_hash=? AND refresh_rotated_at>? AND ${LIVE}
      RETURNING user_id,access_expires_at,expires_at`,
    )
    .bind(
      r.nextAccessTokenHash,
      r.idleExpiresAt,
      r.accessExpiresAt,
      r.idleExpiresAt,
      r.nextRefreshTokenHash,
      r.now,
      r.refreshTokenHash,
      r.reuseGraceSince,
      r.now,
    );

/** 3a. 轮换：原「上一个」退役。 */
const retirePrevious: StatementBuilder = (db, r) =>
  db
    .prepare(
      `INSERT INTO user_session_retired_refresh_tokens(refresh_token_hash,session_id,retired_at)
      SELECT previous_refresh_token_hash,session_id,? FROM user_sessions
      WHERE refresh_token_hash=? AND previous_refresh_token_hash IS NOT NULL AND ${LIVE}`,
    )
    .bind(r.now, r.refreshTokenHash, r.now);

/** 3b. 轮换：当前降为「上一个」，签新的一对。 */
const rotateCurrent: StatementBuilder = (db, r) =>
  db
    .prepare(
      `UPDATE user_sessions SET access_token_hash=?,expires_at=${SLID_EXPIRY},
      access_expires_at=MIN(?,${SLID_EXPIRY}),refresh_token_hash=?,
      previous_refresh_token_hash=refresh_token_hash,refresh_rotated_at=?,last_seen_at=?
      WHERE refresh_token_hash=? AND ${LIVE}
      RETURNING user_id,access_expires_at,expires_at`,
    )
    .bind(
      r.nextAccessTokenHash,
      r.idleExpiresAt,
      r.accessExpiresAt,
      r.idleExpiresAt,
      r.nextRefreshTokenHash,
      r.now,
      r.now,
      r.refreshTokenHash,
      r.now,
    );

/** 读：此前已因被盗结束的会话，它的任意 refresh 也回 `compromised`。 */
const findCompromised: StatementBuilder = (db, r) =>
  db
    .prepare(
      `SELECT end_reason FROM user_sessions WHERE end_reason='compromised' AND (
        refresh_token_hash=? OR previous_refresh_token_hash=? OR ${RETIRED_SESSION}) LIMIT 1`,
    )
    .bind(r.refreshTokenHash, r.refreshTokenHash, r.refreshTokenHash, r.retiredSince);

/** 读：会话未结束但已到期 ⇒ `expired`。 */
const findExpired: StatementBuilder = (db, r) =>
  db
    .prepare(
      `SELECT 1 AS hit FROM user_sessions WHERE ended_at IS NULL AND expires_at<=? AND (
        refresh_token_hash=? OR previous_refresh_token_hash=?) LIMIT 1`,
    )
    .bind(r.now, r.refreshTokenHash, r.refreshTokenHash);

/**
 * 一个 batch 里的语句，按执行顺序排列（对象键序即 batch 顺序）。结果按同名键取，不靠下标。
 *
 * 被出示的 refresh token 只可能命中一行的一种身份（当前 / 上一个 / 退役），「被盗 → 宽限 → 轮换」三组写入条件互斥，
 * 后面的语句看得到前面的结果也不会二次命中。
 */
const ROTATION_STATEMENTS = {
  endCompromised,
  retireUndelivered,
  reissueInGrace,
  retirePrevious,
  rotateCurrent,
  findCompromised,
  findExpired,
} satisfies Record<string, StatementBuilder>;

type RotationStep = keyof typeof ROTATION_STATEMENTS;

/**
 * refresh 轮换 + 重用检测（ADR-0249 §2），一个 batch = 一个事务，不存在「先读后写」的竞争窗口。
 * 轮换与宽限都按客户端定会话到期：mobile 顺延到 `idleExpiresAt`（闲置过期），web / desktop 不动（只由续期延长）。
 */
export async function rotateRefreshToken(
  db: UserD1Session,
  rotation: SessionRotation,
): Promise<RefreshOutcome> {
  const steps = Object.keys(ROTATION_STATEMENTS) as RotationStep[];
  const results = await db.batch(steps.map((step) => ROTATION_STATEMENTS[step](db, rotation)));
  const rowsOf = (step: RotationStep) => results[steps.indexOf(step)]?.results ?? [];

  const rotated = (rowsOf("reissueInGrace")[0] ?? rowsOf("rotateCurrent")[0]) as unknown as
    RotatedRow | undefined;
  if (rotated)
    return {
      kind: "rotated",
      session: {
        userId: rotated.user_id,
        accessExpiresAt: rotated.access_expires_at,
        sessionExpiresAt: rotated.expires_at,
      },
    };
  if (rowsOf("findCompromised").length > 0) return { kind: "compromised" };
  return rowsOf("findExpired").length > 0 ? { kind: "expired" } : { kind: "invalid" };
}
