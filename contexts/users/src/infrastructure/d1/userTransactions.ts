import { UserError } from "../../domain/userError";
import type { LoginExchange } from "../../domain/userRepository";
import { USERNAME_COOLDOWN_MS, USERNAME_HOLD_MS } from "../../domain/userRules";
import type { UserD1Session } from "./d1.types";
import { deviceEnrollmentStatements } from "./devices/loginDeviceRepository";

export async function exchangeLogin(
  db: UserD1Session,
  input: LoginExchange,
): Promise<string | null> {
  const results = await db.batch([
    db
      .prepare(
        `INSERT INTO users(user_id,wallet_address,created_at,updated_at)
      SELECT ?,wallet_address,?,? FROM login_challenges WHERE challenge_id=? AND expires_at>?
      ON CONFLICT(wallet_address) DO NOTHING`,
      )
      .bind(input.newUserId, input.now, input.now, input.challengeId, input.now),
    db
      .prepare(
        `INSERT INTO user_sessions(access_token_hash,access_expires_at,refresh_token_hash,user_id,created_at,expires_at,session_id,login_order)
      SELECT ?,?,?,u.user_id,?,?,?,c.login_order FROM login_challenges c JOIN users u ON u.wallet_address=c.wallet_address
      WHERE c.challenge_id=? AND c.expires_at>? AND (? IS NULL OR NOT EXISTS(
        SELECT 1 FROM user_login_devices d WHERE d.user_id=u.user_id AND d.installation_id=? AND d.login_order>c.login_order))`,
      )
      .bind(
        input.accessTokenHash,
        input.accessExpiresAt,
        input.refreshTokenHash,
        input.now,
        input.expiresAt,
        crypto.randomUUID(),
        input.challengeId,
        input.now,
        input.installation?.installationId ?? null,
        input.installation?.installationId ?? null,
      ),
    db
      .prepare("DELETE FROM login_challenges WHERE challenge_id=? AND expires_at>?")
      .bind(input.challengeId, input.now),
    ...(input.installation
      ? deviceEnrollmentStatements(db, input.accessTokenHash, input.installation, input.now)
      : []),
  ]);
  const inserted = results[1]?.meta.changes;
  const consumed = results[2]?.meta.changes;
  if (inserted === 0) return null;
  if (inserted !== 1 || consumed !== 1) throw new Error("Invalid login transaction result");
  const session = await db
    .prepare("SELECT user_id FROM user_sessions WHERE access_token_hash=?")
    .bind(input.accessTokenHash)
    .first<{ user_id: string }>();
  if (!session) throw new Error("Committed session missing");
  return session.user_id;
}

export async function claimUsername(
  db: UserD1Session,
  userId: string,
  target: string,
  now: number,
): Promise<void> {
  const timestamp = new Date(now).toISOString();
  const cutoff = new Date(now - USERNAME_COOLDOWN_MS).toISOString();
  try {
    await db.batch([
      db
        .prepare(
          `DELETE FROM username_registry WHERE username=? AND held_until IS NOT NULL AND
        (held_until<=? OR (user_id=? AND NOT EXISTS
        (SELECT 1 FROM username_registry WHERE user_id=? AND held_until IS NULL AND acquired_at>?)))`,
        )
        .bind(target, timestamp, userId, userId, cutoff),
      db
        .prepare(
          `UPDATE username_registry SET held_until=? WHERE user_id=? AND held_until IS NULL
        AND username<>? AND acquired_at<=?`,
        )
        .bind(new Date(now + USERNAME_HOLD_MS).toISOString(), userId, target, cutoff),
      // 新名字冲突必须整笔回滚，不能忽略冲突后丢掉旧当前名。
      db
        .prepare(
          `INSERT INTO username_registry(username,user_id,acquired_at,held_until)
        SELECT ?,user_id,?,NULL FROM users WHERE user_id=? AND NOT EXISTS
        (SELECT 1 FROM username_registry WHERE user_id=? AND held_until IS NULL)`,
        )
        .bind(target, timestamp, userId, userId),
    ]);
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.includes("UNIQUE constraint failed: username_registry.username")
    )
      throw new UserError("USERNAME_UNAVAILABLE");
    throw error;
  }
  const current = await db
    .prepare(
      "SELECT username,acquired_at FROM username_registry WHERE user_id=? AND held_until IS NULL",
    )
    .bind(userId)
    .first<{ username: string; acquired_at: string }>();
  if (current?.username === target) return;
  if (current)
    throw new UserError(
      "USERNAME_COOLDOWN",
      new Date(Date.parse(current.acquired_at) + USERNAME_COOLDOWN_MS).toISOString(),
    );
  throw new UserError("USER_NOT_FOUND");
}
