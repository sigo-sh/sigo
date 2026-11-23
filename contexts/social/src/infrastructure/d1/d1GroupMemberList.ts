// 群成员列表的 SOCIAL_DB 读端（SIGLA-2329）：只读 `group_directory` / `group_memberships` 投影，不碰群 DO。
// 用户名前缀端口由 Worker 用 USER_DB 装配（两库不能 join）。
import type {
  GroupMemberListPorts,
  GroupMemberRow,
} from "../../application/group/management/groupMemberList";
import type { GroupRole, GroupVisibility } from "../../domain/social.types";
import type { SocialD1Session } from "./d1BlockRepository";

/** D1 单条语句的绑定参数上限（100）里留出 group_id 的位置。 */
const USER_ID_CHUNK = 90;

interface MemberRow {
  readonly user_id: string;
  readonly role: GroupRole;
  readonly role_rank: number;
  readonly joined_at: string;
  readonly timed_out_until: string | null;
}

const MEMBER_COLUMNS = "user_id, role, role_rank, joined_at, timed_out_until";

function rowOf(row: MemberRow): GroupMemberRow {
  return {
    userId: row.user_id,
    role: row.role,
    roleRank: row.role_rank,
    joinedAt: row.joined_at,
    timedOutUntil: row.timed_out_until,
  };
}

async function membersByIds(
  db: SocialD1Session,
  groupId: string,
  userIds: readonly string[],
): Promise<GroupMemberRow[]> {
  const rows: GroupMemberRow[] = [];
  for (let start = 0; start < userIds.length; start += USER_ID_CHUNK) {
    const chunk = userIds.slice(start, start + USER_ID_CHUNK);
    const { results } = await db
      .prepare(
        `SELECT ${MEMBER_COLUMNS} FROM group_memberships
         WHERE group_id = ? AND user_id IN (${chunk.map(() => "?").join(",")})`,
      )
      .bind(groupId, ...chunk)
      .all<MemberRow>();
    rows.push(...results.map(rowOf));
  }
  return rows;
}

/** 发言者视图用（SIGLA-2329）：这些人在本群的角色（投影；非成员不出现）。 */
export async function readGroupMembershipRoles(
  db: SocialD1Session,
  groupId: string,
  userIds: readonly string[],
): Promise<ReadonlyMap<string, GroupRole>> {
  return new Map((await membersByIds(db, groupId, userIds)).map((row) => [row.userId, row.role]));
}

/** 本群的 admin / owner（申诉复核分配判「除处置人外还有没有 admin」，SIGLA-2329）。 */
export async function readGroupAdminIds(db: SocialD1Session, groupId: string): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT user_id FROM group_memberships WHERE group_id = ? AND role_rank <= 1")
    .bind(groupId)
    .all<{ user_id: string }>();
  return results.map((row) => row.user_id);
}

export function createD1GroupMemberList(
  db: SocialD1Session,
  usernamesByPrefix: GroupMemberListPorts["usernamesByPrefix"],
): GroupMemberListPorts {
  return {
    async group(groupId) {
      const row = await db
        .prepare("SELECT visibility FROM group_directory WHERE group_id = ?")
        .bind(groupId)
        .first<{ visibility: GroupVisibility }>();
      return row === null ? null : { visibility: row.visibility };
    },
    async roleOf(groupId, userId) {
      const row = await db
        .prepare("SELECT role FROM group_memberships WHERE group_id = ? AND user_id = ?")
        .bind(groupId, userId)
        .first<{ role: GroupRole }>();
      return row?.role ?? null;
    },
    async page(groupId, after, limit) {
      const statement =
        after === null
          ? db
              .prepare(
                `SELECT ${MEMBER_COLUMNS} FROM group_memberships WHERE group_id = ?
                 ORDER BY role_rank, joined_at, user_id LIMIT ?`,
              )
              .bind(groupId, limit)
          : db
              .prepare(
                `SELECT ${MEMBER_COLUMNS} FROM group_memberships WHERE group_id = ?
                   AND (role_rank, joined_at, user_id) > (?, ?, ?)
                 ORDER BY role_rank, joined_at, user_id LIMIT ?`,
              )
              .bind(groupId, after.roleRank, after.joinedAt, after.userId, limit);
      const { results } = await statement.all<MemberRow>();
      return results.map(rowOf);
    },
    byUserIds: (groupId, userIds) => membersByIds(db, groupId, userIds),
    async staffCount(groupId) {
      const row = await db
        .prepare("SELECT COUNT(*) AS n FROM group_memberships WHERE group_id = ? AND role_rank < 3")
        .bind(groupId)
        .first<{ n: number }>();
      return row?.n ?? 0;
    },
    usernamesByPrefix,
  };
}
