import type {
  DeviceSession,
  DeviceSessionRepository,
} from "../../../domain/device-sessions/deviceSession";
import type { SessionClient } from "../../../domain/sign-requests/signRequest";
import type { UserD1Session } from "../d1.types";

interface SessionRow {
  session_id: string;
  client: SessionClient;
  device_label: string | null;
  ua: string | null;
  ip_geo: string | null;
  agent_address: string | null;
  agent_name: string | null;
  created_at: string;
  last_seen_at: string | null;
  expires_at: string;
  ended_at: string | null;
  agent_revoked_at: string | null;
  current: number;
}

const COLUMNS = `session_id,client,device_label,ua,ip_geo,agent_address,agent_name,created_at,last_seen_at,expires_at,ended_at,agent_revoked_at`;

function sessionOf(row: SessionRow): DeviceSession {
  return {
    sessionId: row.session_id,
    client: row.client,
    deviceLabel: row.device_label,
    ua: row.ua,
    ipGeo: row.ip_geo,
    agentAddress: row.agent_address,
    agentName: row.agent_name,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    expiresAt: row.expires_at,
    endedAt: row.ended_at,
    agentRevokedAt: row.agent_revoked_at,
    current: row.current === 1,
  };
}

/** agent 未撤销的电脑会话（不看过期：到期未剪枝的 agent 仍占链上名额）。 */
const COMPUTER_AGENTS = `user_id=? AND client IN ('web','desktop') AND agent_name IS NOT NULL AND agent_revoked_at IS NULL`;

export function createD1DeviceSessionRepository(db: UserD1Session): DeviceSessionRepository {
  return {
    async list(userId, currentTokenHash, now) {
      const rows = await db
        .prepare(
          `SELECT ${COLUMNS},(access_token_hash=?) AS current FROM user_sessions
          WHERE user_id=? AND session_id IS NOT NULL AND (expires_at>?
            OR (client IN ('web','desktop') AND agent_name IS NOT NULL AND agent_revoked_at IS NULL))
          ORDER BY (ended_at IS NULL) DESC,created_at DESC LIMIT 100`,
        )
        .bind(currentTokenHash, userId, now)
        .all<SessionRow>();
      return rows.results.map(sessionOf);
    },
    async computerAgents(userId) {
      const rows = await db
        .prepare(
          `SELECT ${COLUMNS},0 AS current FROM user_sessions s WHERE ${COMPUTER_AGENTS}
          AND NOT EXISTS(SELECT 1 FROM user_sessions newer WHERE newer.user_id=s.user_id
            AND newer.agent_name=s.agent_name AND newer.created_at>s.created_at AND newer.agent_revoked_at IS NULL)
          ORDER BY created_at`,
        )
        .bind(userId)
        .all<SessionRow>();
      return rows.results.map(sessionOf);
    },
    async end(userId, sessionId, now) {
      await db
        .prepare(
          "UPDATE user_sessions SET ended_at=?,end_reason='revoked' WHERE user_id=? AND session_id=? AND ended_at IS NULL AND expires_at>?",
        )
        .bind(now, userId, sessionId, now)
        .run();
      return (
        (await db
          .prepare("SELECT 1 FROM user_sessions WHERE user_id=? AND session_id=? AND expires_at>?")
          .bind(userId, sessionId, now)
          .first()) !== null
      );
    },
    async endByAgent(userId, agentAddress, now) {
      await db
        .prepare(
          "UPDATE user_sessions SET ended_at=COALESCE(ended_at,?),end_reason=IIF(ended_at IS NULL,'revoked',end_reason),agent_revoked_at=COALESCE(agent_revoked_at,?) WHERE user_id=? AND agent_address=?",
        )
        .bind(now, now, userId, agentAddress)
        .run();
    },
    async issueComputer(grant) {
      // D1 没有交互式事务：插入与顶掉放在同一 batch（原子）。同名旧会话 = 被顶掉的设备（同名重批即注销旧 agent）。
      const [, displaced] = await db.batch<{ session_id: string; ended_at: string | null }>([
        db
          .prepare(
            `INSERT INTO user_sessions(access_token_hash,access_expires_at,refresh_token_hash,user_id,created_at,expires_at,session_id,client,device_label,ua,ip_geo,agent_address,agent_name,last_seen_at)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          )
          .bind(
            grant.accessTokenHash,
            grant.accessExpiresAt,
            grant.refreshTokenHash,
            grant.userId,
            grant.now,
            grant.expiresAt,
            grant.sessionId,
            grant.client,
            grant.deviceLabel,
            grant.ua,
            grant.ipGeo,
            grant.agentAddress,
            grant.agentName,
            grant.now,
          ),
        db
          .prepare(
            `UPDATE user_sessions SET ended_at=COALESCE(ended_at,?),end_reason=IIF(ended_at IS NULL,'revoked',end_reason),
            agent_revoked_at=?
            WHERE user_id=? AND agent_name=? AND access_token_hash<>? AND agent_revoked_at IS NULL
            RETURNING session_id,ended_at`,
          )
          .bind(grant.now, grant.now, grant.userId, grant.agentName, grant.accessTokenHash),
      ]);
      // ended_at 刚好等于本次时刻的 = 这次才被结束的（之前还登着），要当场踢下线。
      return (displaced?.results ?? [])
        .filter((row) => row.ended_at === grant.now)
        .map((row) => row.session_id);
    },
    async consumeChallenge(challengeId, now) {
      const result = await db
        .prepare("DELETE FROM login_challenges WHERE challenge_id=? AND expires_at>?")
        .bind(challengeId, now)
        .run();
      return result.meta.changes === 1;
    },
    async renewComputer(userId, sessionId, renewal) {
      const result = await db
        .prepare(
          `UPDATE user_sessions SET agent_address=?,expires_at=?,last_seen_at=?
          WHERE user_id=? AND session_id=? AND client IN ('web','desktop') AND ended_at IS NULL AND expires_at>?`,
        )
        .bind(renewal.agentAddress, renewal.expiresAt, renewal.now, userId, sessionId, renewal.now)
        .run();
      return result.meta.changes === 1;
    },
    async isLive(userId, sessionId, now) {
      return (
        (await db
          .prepare(
            "SELECT 1 FROM user_sessions WHERE user_id=? AND session_id=? AND ended_at IS NULL AND expires_at>?",
          )
          .bind(userId, sessionId, now)
          .first()) !== null
      );
    },
  };
}
