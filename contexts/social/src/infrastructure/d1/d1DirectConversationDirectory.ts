import type { DirectConversationDirectory } from "../../application/dm/dmEntry";
import type { SocialD1Session } from "./d1BlockRepository";

/**
 * SOCIAL_DB 私信目录（ADR-0252 §15；ADR-0281 §7 起从 `channels` 拆到 `direct_conversations`）：一对用户一行。只在 open 时写；
 * 用 ON CONFLICT DO NOTHING，不用 INSERT OR IGNORE（后者连 CHECK 违规也静默吞掉，D1 实测）。
 */
export function createD1DirectConversationDirectory(
  db: SocialD1Session,
): DirectConversationDirectory {
  return {
    async has(pair) {
      const row = await db
        .prepare("SELECT 1 AS found FROM direct_conversations WHERE user_lo = ? AND user_hi = ?")
        .bind(pair.lo, pair.hi)
        .first<{ found: number }>();
      return row !== null;
    },
    async register({ conversationId, pair, createdBy, now }) {
      await db
        .prepare(
          "INSERT INTO direct_conversations (conversation_id, user_lo, user_hi, created_by, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_lo, user_hi) DO NOTHING",
        )
        .bind(conversationId, pair.lo, pair.hi, createdBy, now)
        .run();
    },
  };
}

/**
 * 某用户参与的全部私信会话 ID（改已读回执开关时逐个推送，ADR-0252 §5「改设置对已有会话回溯生效」）。
 * 只读目录，不碰会话 DO。
 */
export async function listDirectConversationIds(
  db: SocialD1Session,
  userId: string,
): Promise<string[]> {
  const { results } = await db
    .prepare(
      "SELECT conversation_id FROM direct_conversations WHERE user_lo = ? OR user_hi = ? ORDER BY conversation_id",
    )
    .bind(userId, userId)
    .all<{ conversation_id: string }>();
  return results.map((row) => row.conversation_id);
}
