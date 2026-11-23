// 运营台群查询与群详情读端（ADR-0283 §5，SIGLA-2313）：读 SOCIAL_DB 的 `group_directory` 与市场绑定投影。
// 与公开发现不同，这里**包含**已归档、已取缔、私密与带标识的群——运营要能定位任何群。
import {
  withoutMessageSnapshot,
  type GroupGovernanceAuditView,
  type GroupOpsAuditView,
} from "../../application/group/moderation/groupGovernanceStore";
import type { GroupTombstoneSnapshot } from "../../application/group/moderation/groupOps";
import {
  groupDeletedReasonOf,
  type GroupDeletedReason,
  type GroupOpsSearchRow,
} from "../../domain/group/moderation/groupOps";
import type { SocialD1Session } from "./d1BlockRepository";

interface OpsGroupRow {
  readonly group_id: string;
  readonly name: string;
  readonly origin: GroupOpsSearchRow["origin"];
  readonly visibility: GroupOpsSearchRow["visibility"];
  readonly group_key: string | null;
  readonly owner_id: string | null;
  readonly official: number;
  readonly scam: number;
  readonly impersonation: number;
  readonly member_count: number;
  readonly messages_24h: number;
  readonly created_at: string;
  readonly last_active_at: string;
  readonly archived_at: string | null;
  readonly banned_at: string | null;
}

const SELECT_COLUMNS = `group_id, name, origin, visibility, group_key, owner_id, official, scam, impersonation,
  member_count, messages_24h, created_at, last_active_at, archived_at, banned_at`;

function rowOf(row: OpsGroupRow): GroupOpsSearchRow {
  return {
    groupId: row.group_id,
    name: row.name,
    origin: row.origin,
    visibility: row.visibility,
    groupKey: row.group_key,
    ownerId: row.owner_id,
    official: row.official === 1,
    scam: row.scam === 1,
    impersonation: row.impersonation === 1,
    memberCount: row.member_count,
    messages24h: row.messages_24h,
    createdAt: row.created_at,
    lastActiveAt: row.last_active_at,
    archivedAt: row.archived_at,
    bannedAt: row.banned_at,
  };
}

export interface OpsGroupBinding {
  readonly marketRef: string;
  readonly groupKey: string;
  readonly source: "auto" | "operator";
  readonly boundAt: string;
}

/** 已删除群的墓碑（SOCIAL_DB `group_tombstones`，SIGLA-2345）：它是谁 + 删除前的群治理审计。 */
export interface OpsGroupTombstone {
  readonly groupId: string;
  readonly name: string;
  readonly origin: GroupOpsSearchRow["origin"];
  readonly visibility: GroupOpsSearchRow["visibility"];
  readonly groupKey: string | null;
  readonly ownerId: string | null;
  readonly official: boolean;
  readonly scam: boolean;
  readonly impersonation: boolean;
  readonly createdAt: string;
  readonly archivedAt: string | null;
  readonly bannedAt: string | null;
  readonly bannedBy: string | null;
  readonly deletedAt: string;
  readonly deletedReason: GroupDeletedReason;
  readonly audit: readonly GroupOpsAuditView[];
}

export interface OpsGroupReader {
  /** 按 groupId / 群键 / 市场绑定 / 群名或符号前缀查；含归档与取缔的群。 */
  search(input: {
    readonly query: string;
    readonly limit: number;
  }): Promise<readonly GroupOpsSearchRow[]>;
  find(groupId: string): Promise<GroupOpsSearchRow | null>;
  /** 群键精确匹配（同一群键的历代群都在：退休的旧代际 + 当前的）。 */
  findByKey(groupKey: string): Promise<readonly GroupOpsSearchRow[]>;
  activeBindings(groupKey: string): Promise<readonly OpsGroupBinding[]>;
  tombstone(groupId: string): Promise<OpsGroupTombstone | null>;
  tombstonesByKey(groupKey: string): Promise<readonly OpsGroupTombstone[]>;
  /** 一批群的名字（运营台名字字典）；查不到的 ID 不出现。一条语句（json_each）。 */
  names(groupIds: readonly string[]): Promise<Readonly<Record<string, OpsGroupName>>>;
}

export interface OpsGroupName {
  readonly name: string;
  readonly origin: GroupOpsSearchRow["origin"];
}

/** 墓碑的写端（保留期作业在清空群 DO 前写，SIGLA-2345）。 */
export interface GroupTombstoneStore {
  save(snapshot: GroupTombstoneSnapshot, deletedAt: string): Promise<void>;
  /** 删掉删除时刻早于 cutoff 的墓碑（满 1 年）。 */
  prune(cutoff: string): Promise<void>;
}

interface TombstoneRow {
  readonly group_id: string;
  readonly name: string;
  readonly origin: GroupOpsSearchRow["origin"];
  readonly visibility: GroupOpsSearchRow["visibility"];
  readonly group_key: string | null;
  readonly owner_id: string | null;
  readonly official: number;
  readonly scam: number;
  readonly impersonation: number;
  readonly created_at: string;
  readonly archived_at: string | null;
  readonly banned_at: string | null;
  readonly banned_by: string | null;
  readonly deleted_at: string;
  readonly deleted_reason: GroupDeletedReason;
  readonly audit_json: string;
}

const TOMBSTONE_COLUMNS = `group_id, name, origin, visibility, group_key, owner_id, official, scam, impersonation,
  created_at, archived_at, banned_at, banned_by, deleted_at, deleted_reason, audit_json`;

/** 旧墓碑（剥离前写的）读出来也不带消息快照。 */
function parseAudit(json: string): readonly GroupOpsAuditView[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value)
      ? (value as GroupGovernanceAuditView[]).map(withoutMessageSnapshot)
      : [];
  } catch {
    return [];
  }
}

function tombstoneOf(row: TombstoneRow): OpsGroupTombstone {
  return {
    groupId: row.group_id,
    name: row.name,
    origin: row.origin,
    visibility: row.visibility,
    groupKey: row.group_key,
    ownerId: row.owner_id,
    official: row.official === 1,
    scam: row.scam === 1,
    impersonation: row.impersonation === 1,
    createdAt: row.created_at,
    archivedAt: row.archived_at,
    bannedAt: row.banned_at,
    bannedBy: row.banned_by,
    deletedAt: row.deleted_at,
    deletedReason: row.deleted_reason,
    audit: parseAudit(row.audit_json),
  };
}

export function createD1GroupTombstoneStore(db: SocialD1Session): GroupTombstoneStore {
  return {
    async save(snapshot, deletedAt) {
      await db
        .prepare(
          `INSERT INTO group_tombstones (${TOMBSTONE_COLUMNS})
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(group_id) DO UPDATE SET audit_json = excluded.audit_json,
             deleted_at = excluded.deleted_at`,
        )
        .bind(
          snapshot.groupId,
          snapshot.name,
          snapshot.origin,
          snapshot.visibility,
          snapshot.groupKey,
          snapshot.ownerId,
          snapshot.official ? 1 : 0,
          snapshot.scam ? 1 : 0,
          snapshot.impersonation ? 1 : 0,
          snapshot.createdAt,
          snapshot.archivedAt,
          snapshot.bannedAt,
          snapshot.bannedBy,
          deletedAt,
          groupDeletedReasonOf(snapshot),
          JSON.stringify(snapshot.audit),
        )
        .run();
    },
    async prune(cutoff) {
      await db.prepare("DELETE FROM group_tombstones WHERE deleted_at < ?").bind(cutoff).run();
    },
  };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export function createD1OpsGroupReader(db: SocialD1Session): OpsGroupReader {
  return {
    async names(groupIds) {
      if (groupIds.length === 0) return {};
      const { results } = await db
        .prepare(
          `SELECT group_id, name, origin FROM group_directory
           WHERE group_id IN (SELECT value FROM json_each(?))`,
        )
        .bind(JSON.stringify(groupIds))
        .all<{ group_id: string; name: string; origin: OpsGroupName["origin"] }>();
      return Object.fromEntries(
        results.map((row) => [row.group_id, { name: row.name, origin: row.origin }]),
      );
    },
    async search({ query, limit }) {
      const prefix = `${escapeLike(query)}%`;
      const any = `%${escapeLike(query)}%`;
      const { results } = await db
        .prepare(
          `SELECT ${SELECT_COLUMNS} FROM group_directory d
           WHERE d.group_id = ?
             OR d.group_key = ?
             OR d.name_key LIKE ? ESCAPE '\\'
             OR d.name_key LIKE ? ESCAPE '\\'
             OR d.symbol_key LIKE ? ESCAPE '\\'
             OR EXISTS (
               SELECT 1 FROM group_market_bindings b
               WHERE b.group_key = d.group_key AND b.market_ref = ? AND b.closed_at IS NULL
             )
           ORDER BY d.last_active_at DESC, d.group_id
           LIMIT ?`,
        )
        .bind(query, query, prefix, any, any, query, limit)
        .all<OpsGroupRow>();
      return results.map(rowOf);
    },

    async findByKey(groupKey) {
      const { results } = await db
        .prepare(
          `SELECT ${SELECT_COLUMNS} FROM group_directory WHERE group_key = ?
           ORDER BY created_at DESC, group_id`,
        )
        .bind(groupKey)
        .all<OpsGroupRow>();
      return results.map(rowOf);
    },

    async tombstone(groupId) {
      const row = await db
        .prepare(`SELECT ${TOMBSTONE_COLUMNS} FROM group_tombstones WHERE group_id = ?`)
        .bind(groupId)
        .first<TombstoneRow>();
      return row === null ? null : tombstoneOf(row);
    },

    async tombstonesByKey(groupKey) {
      const { results } = await db
        .prepare(
          `SELECT ${TOMBSTONE_COLUMNS} FROM group_tombstones WHERE group_key = ?
           ORDER BY deleted_at DESC`,
        )
        .bind(groupKey)
        .all<TombstoneRow>();
      return results.map(tombstoneOf);
    },

    async find(groupId) {
      const row = await db
        .prepare(`SELECT ${SELECT_COLUMNS} FROM group_directory WHERE group_id = ?`)
        .bind(groupId)
        .first<OpsGroupRow>();
      return row === null ? null : rowOf(row);
    },

    async activeBindings(groupKey) {
      const { results } = await db
        .prepare(
          `SELECT market_ref, group_key, source, bound_at FROM group_market_bindings
           WHERE group_key = ? AND closed_at IS NULL ORDER BY market_ref`,
        )
        .bind(groupKey)
        .all<{
          market_ref: string;
          group_key: string;
          source: "auto" | "operator";
          bound_at: string;
        }>();
      return results.map((row) => ({
        marketRef: row.market_ref,
        groupKey: row.group_key,
        source: row.source,
        boundAt: row.bound_at,
      }));
    },
  };
}
