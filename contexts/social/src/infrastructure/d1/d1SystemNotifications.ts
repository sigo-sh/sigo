// Sigla 系统通知通道的读写端（SIGLA-2329）：`social_notifications` 里的 `appeal_result` / `report_result` 两类。
// 写入端在申诉 / 举报结案处（d1ModerationAppeals / d1ReportResultNotifier）；这里只读与标已读。
// 新 → 旧 keyset（created_at, notification_id），走 `social_notifications_by_user` 索引。
import type {
  SocialSystemNotificationPage,
  SocialSystemNotificationView,
} from "../../domain/value-objects/groupProtocol";
import type { SocialD1Session } from "./d1BlockRepository";

export const SYSTEM_NOTIFICATION_PAGE_SIZE = 50;
const SYSTEM_KINDS = "('appeal_result','report_result')";

interface NotificationRow {
  readonly notification_id: string;
  readonly kind: SocialSystemNotificationView["kind"];
  readonly group_id: string | null;
  readonly subject_id: string | null;
  readonly outcome: string | null;
  readonly created_at: string;
  readonly read_at: string | null;
}

function encodeCursor(row: NotificationRow): string {
  return `${row.created_at}|${row.notification_id}`;
}

function decodeCursor(cursor: string): { createdAt: string; notificationId: string } | null {
  const [createdAt, notificationId, extra] = cursor.split("|");
  if (createdAt === undefined || notificationId === undefined || extra !== undefined) return null;
  return { createdAt, notificationId };
}

export interface SystemNotificationStore {
  /** `cursor` 不合法 → null（路由回 400）。 */
  readonly page: (
    userId: string,
    cursor: string | null,
  ) => Promise<SocialSystemNotificationPage | null>;
  /** 标已读（幂等）：`ids` 为空 = 全部标已读。 */
  readonly markRead: (userId: string, ids: readonly string[], now: string) => Promise<void>;
}

export function createD1SystemNotifications(db: SocialD1Session): SystemNotificationStore {
  return {
    async page(userId, cursor) {
      const after = cursor === null ? null : decodeCursor(cursor);
      if (cursor !== null && after === null) return null;
      const statement =
        after === null
          ? db
              .prepare(
                `SELECT notification_id, kind, group_id, subject_id, outcome, created_at, read_at
                 FROM social_notifications WHERE user_id = ? AND kind IN ${SYSTEM_KINDS}
                 ORDER BY created_at DESC, notification_id DESC LIMIT ?`,
              )
              .bind(userId, SYSTEM_NOTIFICATION_PAGE_SIZE + 1)
          : db
              .prepare(
                `SELECT notification_id, kind, group_id, subject_id, outcome, created_at, read_at
                 FROM social_notifications WHERE user_id = ? AND kind IN ${SYSTEM_KINDS}
                   AND (created_at, notification_id) < (?, ?)
                 ORDER BY created_at DESC, notification_id DESC LIMIT ?`,
              )
              .bind(
                userId,
                after.createdAt,
                after.notificationId,
                SYSTEM_NOTIFICATION_PAGE_SIZE + 1,
              );
      const { results } = await statement.all<NotificationRow>();
      const page = results.slice(0, SYSTEM_NOTIFICATION_PAGE_SIZE);
      const last = page.at(-1);
      const unread =
        cursor === null
          ? await db
              .prepare(
                `SELECT COUNT(*) AS n FROM social_notifications
                 WHERE user_id = ? AND kind IN ${SYSTEM_KINDS} AND read_at IS NULL`,
              )
              .bind(userId)
              .first<{ n: number }>()
          : null;
      return {
        notifications: page.map((row) => ({
          notificationId: row.notification_id,
          kind: row.kind,
          groupId: row.group_id,
          subjectId: row.subject_id,
          outcome: row.outcome,
          createdAt: row.created_at,
          readAt: row.read_at,
        })),
        nextCursor:
          results.length > SYSTEM_NOTIFICATION_PAGE_SIZE && last !== undefined
            ? encodeCursor(last)
            : null,
        ...(unread === null ? {} : { unreadCount: unread?.n ?? 0 }),
      };
    },
    async markRead(userId, ids, now) {
      await (ids.length === 0
        ? db
            .prepare(
              `UPDATE social_notifications SET read_at = ?
                 WHERE user_id = ? AND kind IN ${SYSTEM_KINDS} AND read_at IS NULL`,
            )
            .bind(now, userId)
            .run()
        : db
            .prepare(
              `UPDATE social_notifications SET read_at = ?
                 WHERE user_id = ? AND kind IN ${SYSTEM_KINDS} AND read_at IS NULL
                   AND notification_id IN (${ids.map(() => "?").join(",")})`,
            )
            .bind(now, userId, ...ids)
            .run());
    },
  };
}
