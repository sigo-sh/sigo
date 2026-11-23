import type { AvatarKind, UserBadge, UserCardRecord } from "../../domain/user.types";
import type { UserD1Session } from "./d1.types";

/** D1 单条语句最多绑定 100 个参数；超出的 ID 分块进同一个 batch。 */
const D1_MAX_BOUND_PARAMETERS = 100;

interface UserCardRow {
  user_id: string;
  username: string | null;
  display_name: string | null;
  avatar_kind: AvatarKind;
  avatar_key: string;
  badge: UserBadge;
  deactivated_at: string | null;
}

export async function findUserCards(
  db: UserD1Session,
  userIds: readonly string[],
): Promise<readonly UserCardRecord[]> {
  if (userIds.length === 0) return [];
  const statements = [];
  for (let start = 0; start < userIds.length; start += D1_MAX_BOUND_PARAMETERS) {
    const chunk = userIds.slice(start, start + D1_MAX_BOUND_PARAMETERS);
    statements.push(
      db
        .prepare(
          `SELECT u.user_id,n.username,u.display_name,u.avatar_kind,u.avatar_key,u.badge,u.deactivated_at
    FROM users u LEFT JOIN username_registry n ON n.user_id=u.user_id AND n.held_until IS NULL
    WHERE u.user_id IN (${chunk.map(() => "?").join(",")})`,
        )
        .bind(...chunk),
    );
  }
  const results = await db.batch<UserCardRow>(statements);
  return results.flatMap((result) =>
    result.results.map((row) => ({
      userId: row.user_id,
      username: row.username,
      displayName: row.display_name,
      avatarKind: row.avatar_kind,
      avatarKey: row.avatar_key,
      badge: row.badge,
      deactivatedAt: row.deactivated_at,
    })),
  );
}
