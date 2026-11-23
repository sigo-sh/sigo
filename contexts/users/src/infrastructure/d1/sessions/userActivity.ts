import type { UserD1Session } from "../d1.types";

/**
 * 用户最近一次用 App 的时刻：任何服务（server / bot / strategy）校验会话都会刷新会话的 `last_seen_at`（按分钟节流），
 * 取这个用户所有会话里最晚的（含已退出的；没刷新过的按创建时刻）。只供可信 RPC 使用（策略的休眠判定，SIGLA-1879）。
 */
export function createUserActivityReader(db: UserD1Session) {
  return {
    async lastSeenAt(userId: string): Promise<string | null> {
      const row = await db
        .prepare(
          "SELECT MAX(COALESCE(last_seen_at, created_at)) AS seen FROM user_sessions WHERE user_id=?",
        )
        .bind(userId)
        .first<{ seen: string | null }>();
      return row?.seen ?? null;
    },
  };
}
