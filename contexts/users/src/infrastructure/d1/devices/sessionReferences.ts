import type { UserD1Session } from "../d1.types";

/**
 * 只供 bot → server 的可信 RPC 使用（`SessionRpc.verifySessionReference`）：按会话 id 复验会话仍有效。
 * bot 建连与每条消息的兜底复验都走它，每次直查、不缓存（ADR-0310）。
 */
export function createSessionReferences(db: UserD1Session) {
  return {
    async active(userId: string, sessionId: string, now: string) {
      return (
        (await db
          .prepare(
            "SELECT 1 FROM user_sessions WHERE user_id=? AND session_id=? AND expires_at>? AND ended_at IS NULL",
          )
          .bind(userId, sessionId, now)
          .first()) !== null
      );
    },
  };
}
