// SOCIAL_DB 的公开群发现读端（ADR-0284 §4 §5，SIGLA-2301）：`group_directory` 投影上的搜索与目录查询。
// 写入端在群 DO（`d1GroupProjections`）；这里只读，并且只读「公开 + 未归档」的已落地群。
import type { GroupDiscoveryRepository } from "../../application/group/groupDiscovery";
import type { GroupSearchCandidate } from "../../domain/group/groupDiscovery";
import type { GroupOrigin } from "../../domain/social.types";
import type { SocialD1Session } from "./d1BlockRepository";

interface DirectoryRow {
  readonly group_id: string;
  readonly name: string;
  readonly origin: GroupOrigin;
  readonly official: number;
  readonly scam: number;
  readonly impersonation: number;
  readonly member_count: number;
  readonly messages_24h: number;
  readonly created_at: string;
  readonly last_active_at: string;
  readonly group_key: string | null;
  readonly joined: number;
  readonly name_key: string;
  readonly symbol_key: string;
}

const SELECT_COLUMNS = `d.group_id, d.name, d.origin, d.official, d.scam, d.impersonation,
  d.member_count, d.messages_24h, d.created_at, d.last_active_at, d.group_key, d.name_key,
  d.symbol_key`;

const DISCOVERABLE = `d.visibility = 'public' AND d.archived_at IS NULL
  AND d.scam = 0 AND d.impersonation = 0`;

function joinedExpression(viewerId: string | null): {
  readonly sql: string;
  readonly values: string[];
} {
  return viewerId === null
    ? { sql: "0 AS joined", values: [] }
    : {
        sql: `EXISTS (SELECT 1 FROM group_memberships m
          WHERE m.group_id = d.group_id AND m.user_id = ?) AS joined`,
        values: [viewerId],
      };
}

function rowOf(row: DirectoryRow): GroupSearchCandidate {
  return {
    groupId: row.group_id,
    name: row.name,
    origin: row.origin,
    official: row.official === 1,
    scam: row.scam === 1,
    impersonation: row.impersonation === 1,
    memberCount: row.member_count,
    messages24h: row.messages_24h,
    createdAt: row.created_at,
    lastActiveAt: row.last_active_at,
    groupKey: row.group_key,
    joined: row.joined === 1,
    nameKey: row.name_key,
    symbolKey: row.symbol_key,
  };
}

/** LIKE 里的 `%` / `_` / `\` 转义；查询串本身已规范化。 */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export function createD1GroupDiscovery(db: SocialD1Session): GroupDiscoveryRepository {
  return {
    async search({ query, viewerId, limit }) {
      const prefix = `${escapeLike(query)}%`;
      const word = `% ${escapeLike(query)}%`;
      const joined = joinedExpression(viewerId);
      const { results } = await db
        .prepare(
          `SELECT ${SELECT_COLUMNS}, ${joined.sql}
           FROM group_directory d
           WHERE ${DISCOVERABLE}
             AND (d.name_key LIKE ? ESCAPE '\\' OR d.name_key LIKE ? ESCAPE '\\'
               OR d.symbol_key LIKE ? ESCAPE '\\' OR d.symbol_key LIKE ? ESCAPE '\\')
           ORDER BY d.official DESC, d.messages_24h DESC, d.member_count DESC
           LIMIT ?`,
        )
        .bind(...joined.values, prefix, word, prefix, word, limit)
        .all<DirectoryRow>();
      return results.map(rowOf);
    },

    async directoryByOrigin({ viewerId, origins, limit }) {
      const joined = joinedExpression(viewerId);
      const placeholders = origins.map(() => "?").join(", ");
      const { results } = await db
        .prepare(
          `SELECT ${SELECT_COLUMNS}, ${joined.sql}
           FROM group_directory d
           WHERE ${DISCOVERABLE} AND d.origin IN (${placeholders})
           ORDER BY d.messages_24h DESC, d.member_count DESC
           LIMIT ?`,
        )
        .bind(...joined.values, ...origins, limit)
        .all<DirectoryRow>();
      return results.map(rowOf);
    },
  };
}
