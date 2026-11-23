import type { SessionClient } from "../../domain/sign-requests/signRequest";
import type { LoginChallenge, ProfileUpdate } from "../../domain/user.types";
import type { FollowCountSource, UserRepository } from "../../domain/userRepository";
import type { UserD1Session } from "./d1.types";
import { rotateRefreshToken } from "./refreshRotation";
import { findUserCards } from "./userCards";
import { profileFromRow, USER_JOIN, USER_PROJECTION, type UserRow } from "./userRows";
import { claimUsername, exchangeLogin } from "./userTransactions";

/** D1 单条语句最多绑定 100 个参数；地址隐私过滤按此分块。 */
const D1_MAX_PARAMETERS = 100;

interface ChallengeRow {
  challenge_id: string;
  wallet_address: string;
  message: string;
  created_at: string;
  expires_at: string;
}

/**
 * `avatarUrlOf`：上传头像 key → 公开 URL（由装配方按环境的公开媒体 origin 提供，客户端不拼 R2 地址）。
 * `followCounts`：资料里的关注 / 粉丝数（权威在 SOCIAL_DB，SIGLA-1933），由装配方接线。
 */
export function createD1UserRepository(
  db: UserD1Session,
  avatarUrlOf: (key: string) => string,
  followCounts: FollowCountSource,
): UserRepository {
  async function profilesOf(rows: readonly UserRow[]) {
    const counts = await followCounts.countsOf(rows.map((row) => row.user_id));
    return rows.map((row) => ({
      row,
      profile: profileFromRow(row, avatarUrlOf, counts.get(row.user_id)),
    }));
  }
  async function profileOf(row: UserRow | null) {
    if (!row) return null;
    const [entry] = await profilesOf([row]);
    return entry?.profile ?? null;
  }
  return {
    async saveChallenge(c: LoginChallenge) {
      await db.batch([
        db.prepare("UPDATE user_login_clock SET ordinal=ordinal+1 WHERE id=1"),
        db
          .prepare(
            `INSERT INTO login_challenges(challenge_id,wallet_address,message,created_at,expires_at,login_order)
          VALUES (?,?,?,?,?,(SELECT ordinal FROM user_login_clock WHERE id=1))`,
          )
          .bind(c.challengeId, c.walletAddress, c.message, c.createdAt, c.expiresAt),
      ]);
    },
    async findChallenge(id) {
      const row = await db
        .prepare(
          "SELECT challenge_id,wallet_address,message,created_at,expires_at FROM login_challenges WHERE challenge_id=?",
        )
        .bind(id)
        .first<ChallengeRow>();
      return row
        ? {
            challengeId: row.challenge_id,
            walletAddress: row.wallet_address,
            message: row.message,
            createdAt: row.created_at,
            expiresAt: row.expires_at,
          }
        : null;
    },
    exchangeLogin: (input) => exchangeLogin(db, input),
    async findSession(hash, now) {
      const row = await db
        .prepare(
          "SELECT user_id FROM user_sessions WHERE access_token_hash=? AND access_expires_at>? AND expires_at>? AND ended_at IS NULL",
        )
        .bind(hash, now, now)
        .first<{ user_id: string }>();
      if (row) await touchDevice(db, hash, now);
      return row?.user_id ?? null;
    },
    async findSessionIdentity(hash, now) {
      const row = await db
        .prepare(
          "SELECT s.user_id,u.wallet_address,s.session_id,s.client FROM user_sessions s JOIN users u ON u.user_id=s.user_id WHERE s.access_token_hash=? AND s.access_expires_at>? AND s.expires_at>? AND s.ended_at IS NULL",
        )
        .bind(hash, now, now)
        .first<{
          user_id: string;
          wallet_address: string;
          session_id: string;
          client: SessionClient;
        }>();
      if (row) await touchDevice(db, hash, now);
      return row
        ? {
            userId: row.user_id,
            walletAddress: row.wallet_address,
            client: row.client,
            sessionId: row.session_id,
          }
        : null;
    },
    // 会话结束不删行（ADR-0207 §6）：电脑会话的 agent 可能仍在链上，行留着供「待撤销」。
    async revokeSession(hash, now) {
      await db
        .prepare(
          "UPDATE user_sessions SET ended_at=?,end_reason='signed_out' WHERE access_token_hash=? AND ended_at IS NULL",
        )
        .bind(now, hash)
        .run();
    },
    rotateRefreshToken: (rotation) => rotateRefreshToken(db, rotation),
    async revokeSessions(userId, now) {
      await db
        .prepare(
          "UPDATE user_sessions SET ended_at=?,end_reason='signed_out' WHERE user_id=? AND ended_at IS NULL",
        )
        .bind(now, userId)
        .run();
    },
    async findUser(userId) {
      const row = await db
        .prepare(
          USER_PROJECTION +
            " FROM users u " +
            USER_JOIN +
            " WHERE u.user_id=? AND u.deactivated_at IS NULL",
        )
        .bind(userId)
        .first<UserRow>();
      return profileOf(row);
    },
    async findUsernameAcquiredAt(userId) {
      const row = await db
        .prepare("SELECT acquired_at FROM username_registry WHERE user_id=? AND held_until IS NULL")
        .bind(userId)
        .first<{ acquired_at: string }>();
      return row?.acquired_at ?? null;
    },
    async findUserByWalletAddress(walletAddress) {
      const row = await db
        .prepare(
          USER_PROJECTION +
            " FROM users u " +
            USER_JOIN +
            " WHERE u.wallet_address=? AND u.deactivated_at IS NULL",
        )
        .bind(walletAddress)
        .first<UserRow>();
      return profileOf(row);
    },
    async findNamedUsers(userIds) {
      if (userIds.length === 0) return [];
      const statements = [];
      for (let start = 0; start < userIds.length; start += D1_MAX_PARAMETERS) {
        const chunk = userIds.slice(start, start + D1_MAX_PARAMETERS);
        statements.push(
          db
            .prepare(
              USER_PROJECTION +
                " FROM users u " +
                USER_JOIN +
                ` WHERE u.user_id IN (${chunk.map(() => "?").join(",")})
                AND u.deactivated_at IS NULL
                AND n.username IS NOT NULL`,
            )
            .bind(...chunk),
        );
      }
      const results = await db.batch<UserRow>(statements);
      return (await profilesOf(results.flatMap((result) => result.results))).map(
        (entry) => entry.profile,
      );
    },
    findUserCards: (userIds) => findUserCards(db, userIds),
    async searchUsers(query, limit) {
      const pattern = `${escapeLikePrefix(query)}%`;
      const { results } = await db
        .prepare(
          USER_PROJECTION +
            " FROM users u " +
            USER_JOIN +
            ` WHERE u.deactivated_at IS NULL
            AND COALESCE((SELECT discoverable FROM user_settings WHERE user_id=u.user_id),1)=1
            AND n.username IS NOT NULL
            AND (n.username LIKE ? ESCAPE '\\' OR lower(u.display_name) LIKE ? ESCAPE '\\')
          ORDER BY n.username
          LIMIT ?`,
        )
        .bind(pattern, pattern, limit)
        .all<UserRow>();
      return (await profilesOf(results)).map(({ row, profile }) => ({
        userId: row.user_id,
        username: profile.username ?? "",
        displayName: profile.displayName,
        walletAddress: row.wallet_address,
        avatar: profile.avatar,
        followerCount: profile.followerCount,
        showTradingStats: profile.showTradingStats,
      }));
    },
    async listUsernamesByPrefix(prefix, after, limit) {
      // 用户名只含 [a-z0-9]（表 CHECK 守），`prefix || '~'` 是严格上界（'~' 大于所有合法字符），走主键区间扫描。
      const lower = after !== null && after > prefix ? after : prefix;
      const { results } = await db
        .prepare(
          `SELECT n.user_id, n.username FROM username_registry n
           JOIN users u ON u.user_id = n.user_id AND u.deactivated_at IS NULL
           WHERE n.held_until IS NULL AND n.username >= ? AND n.username < ?
             AND (? IS NULL OR n.username > ?)
           ORDER BY n.username
           LIMIT ?`,
        )
        .bind(lower, `${prefix}~`, after, after, limit)
        .all<{ user_id: string; username: string }>();
      return results.map((row) => ({ userId: row.user_id, username: row.username }));
    },
    async findTraderRecordsByAddresses(addresses) {
      if (addresses.length === 0) return [];
      const statements = [];
      for (let start = 0; start < addresses.length; start += D1_MAX_PARAMETERS) {
        const chunk = addresses.slice(start, start + D1_MAX_PARAMETERS);
        statements.push(
          db
            .prepare(
              USER_PROJECTION +
                " FROM users u " +
                USER_JOIN +
                ` WHERE u.wallet_address IN (${chunk.map(() => "?").join(",")})
                AND u.deactivated_at IS NULL
                AND n.username IS NOT NULL`,
            )
            .bind(...chunk),
        );
      }
      const results = await db.batch<UserRow>(statements);
      return (await profilesOf(results.flatMap((result) => result.results))).map(
        ({ row, profile }) => ({
          userId: row.user_id,
          username: profile.username ?? "",
          displayName: profile.displayName,
          walletAddress: row.wallet_address,
          avatar: profile.avatar,
          followerCount: profile.followerCount,
          showTradingStats: profile.showTradingStats,
          discoverable: profile.discoverable,
        }),
      );
    },
    async findIndiscoverableAddresses(addresses) {
      if (addresses.length === 0) return new Set();
      const statements = [];
      for (let start = 0; start < addresses.length; start += D1_MAX_PARAMETERS) {
        const chunk = addresses.slice(start, start + D1_MAX_PARAMETERS);
        statements.push(
          db
            .prepare(
              `SELECT DISTINCT u.wallet_address
            FROM users u
            LEFT JOIN user_settings s ON s.user_id=u.user_id
            WHERE u.wallet_address IN (${chunk.map(() => "?").join(",")})
              AND u.deactivated_at IS NULL
              AND COALESCE(s.discoverable,1)=0
              AND EXISTS (
                SELECT 1 FROM username_registry n
                WHERE n.user_id=u.user_id AND n.held_until IS NULL
              )`,
            )
            .bind(...chunk),
        );
      }
      const results = await db.batch<{ wallet_address: string }>(statements);
      return new Set(
        results.flatMap((result) => result.results.map((row) => row.wallet_address.toLowerCase())),
      );
    },
    async findUsername(username) {
      const row = await db
        .prepare("SELECT username,user_id,held_until FROM username_registry WHERE username=?")
        .bind(username)
        .first<{ username: string; user_id: string; held_until: string | null }>();
      return row
        ? { username: row.username, userId: row.user_id, heldUntil: row.held_until }
        : null;
    },
    updateProfile: (userId, update, now) => updateProfile(db, userId, update, now),
    claimUsername: (userId, username, now) => claimUsername(db, userId, username, now),
    replaceAvatar: (userId, uploadKey, now) => replaceAvatar(db, userId, uploadKey, now),
  };
}

/** 前缀里的 LIKE 元字符转义（`\` / `%` / `_`），避免把用户输入当通配符。 */
function escapeLikePrefix(query: string): string {
  return query.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/** 会话与 mobile 安装设备的「最近活跃」，按分钟节流写入。 */
async function touchDevice(db: UserD1Session, tokenHash: string, now: string): Promise<void> {
  const stale = new Date(Date.parse(now) - 60_000).toISOString();
  await db.batch([
    db
      .prepare(
        `UPDATE user_login_devices SET last_seen_at=? WHERE device_id=(
    SELECT device_id FROM user_sessions WHERE access_token_hash=? AND access_expires_at>? AND expires_at>? AND ended_at IS NULL) AND last_seen_at<?`,
      )
      .bind(now, tokenHash, now, now, stale),
    db
      .prepare(
        "UPDATE user_sessions SET last_seen_at=? WHERE access_token_hash=? AND ended_at IS NULL AND (last_seen_at IS NULL OR last_seen_at<?)",
      )
      .bind(now, tokenHash, stale),
  ]);
}

async function updateProfile(
  db: UserD1Session,
  userId: string,
  update: ProfileUpdate,
  now: string,
): Promise<void> {
  // 头像只经专用端点改（replaceAvatar），资料更新管昵称 / 简介 / 公开交易表现开关。
  const statements = [
    db
      .prepare(
        `UPDATE users SET
    display_name=CASE WHEN ? THEN ? ELSE display_name END,
    bio=CASE WHEN ? THEN ? ELSE bio END,updated_at=? WHERE user_id=?`,
      )
      .bind(
        update.displayName !== undefined ? 1 : 0,
        update.displayName ?? null,
        update.bio !== undefined ? 1 : 0,
        update.bio ?? null,
        now,
        userId,
      ),
  ];
  // user_settings 无行 = 默认；首次写开关才落行。只更新这次传了的列，未传的列保留原值。
  const settings = [
    ...(update.showTradingStats === undefined
      ? []
      : [{ column: "show_trading_stats", value: update.showTradingStats ? 1 : 0 }]),
    ...(update.discoverable === undefined
      ? []
      : [{ column: "discoverable", value: update.discoverable ? 1 : 0 }]),
  ];
  if (settings.length > 0)
    statements.push(
      db
        .prepare(
          `INSERT INTO user_settings(user_id,${settings.map((item) => item.column).join(",")},updated_at) VALUES (?,${settings.map(() => "?").join(",")},?)
    ON CONFLICT(user_id) DO UPDATE SET ${settings.map((item) => `${item.column}=excluded.${item.column}`).join(",")},updated_at=excluded.updated_at`,
        )
        .bind(userId, ...settings.map((item) => item.value), now),
    );
  await db.batch(statements);
}

async function replaceAvatar(
  db: UserD1Session,
  userId: string,
  uploadKey: string | null,
  now: string,
): Promise<string | null> {
  const previous = await db
    .prepare("SELECT avatar_kind,avatar_key FROM users WHERE user_id=?")
    .bind(userId)
    .first<{ avatar_kind: string; avatar_key: string }>();
  await db
    .prepare("UPDATE users SET avatar_kind=?,avatar_key=?,updated_at=? WHERE user_id=?")
    .bind(uploadKey === null ? "preset" : "upload", uploadKey ?? "default", now, userId)
    .run();
  return previous?.avatar_kind === "upload" ? previous.avatar_key : null;
}
