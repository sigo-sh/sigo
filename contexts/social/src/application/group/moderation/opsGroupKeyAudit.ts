// 运营台审计页按群键并入群治理审计（ADR-0283 §7，SIGLA-2347）：同一群键的历代群——目录里的（活着 / 已归档）
// 现读群 DO，已删除的读 D1 墓碑——按同一时间窗、运营人员与 keyset 游标过滤。条目一律不带消息快照。
// 与 D1 `ops_audit` 的归并翻页由壳按共用排序键（`createdAt|auditId`）做。
import type { OpsGroupReader } from "../../../infrastructure/d1/d1OpsGroups";
import {
  withoutMessageSnapshot,
  type GroupGovernanceAuditQuery,
  type GroupOpsAuditView,
} from "./groupGovernanceStore";

export type OpsGroupKeyAuditItem = GroupOpsAuditView & {
  readonly source: "group";
  readonly groupId: string;
  readonly groupName: string;
  readonly groupDeleted: boolean;
};

export interface OpsGroupKeyAuditDependencies {
  readonly reader: Pick<OpsGroupReader, "findByKey" | "tombstonesByKey">;
  /** 一个群 DO 的群治理审计；群 DO 不可用 = 空。 */
  readonly groupAudit: (
    groupId: string,
    query: GroupGovernanceAuditQuery,
  ) => Promise<readonly GroupOpsAuditView[]>;
}

/** 墓碑里的条目按与群 DO 同一判据过滤（群 DO 在 SQL 里过滤）。 */
function inWindow(entry: GroupOpsAuditView, query: GroupGovernanceAuditQuery): boolean {
  if (query.since !== undefined && entry.createdAt < query.since) return false;
  if (query.until !== undefined && entry.createdAt >= query.until) return false;
  if (query.operatorId !== undefined && entry.operatorId !== query.operatorId) return false;
  const before = query.before;
  if (before === undefined) return true;
  return (
    entry.createdAt < before.createdAt ||
    (entry.createdAt === before.createdAt && entry.auditId < before.auditId)
  );
}

export async function readOpsGroupKeyAudit(
  deps: OpsGroupKeyAuditDependencies,
  groupKey: string,
  query: GroupGovernanceAuditQuery,
): Promise<{
  readonly items: readonly OpsGroupKeyAuditItem[];
  readonly groupIds: readonly string[];
  /** 跳转目标：优先没归档的那个（同一群键同一时刻至多一个活群）。 */
  readonly landedGroupId: string | null;
}> {
  const [rows, tombstones] = await Promise.all([
    deps.reader.findByKey(groupKey),
    deps.reader.tombstonesByKey(groupKey),
  ]);
  const live = await Promise.all(
    rows.map(async (row) =>
      (await deps.groupAudit(row.groupId, { ...query, limit: query.limit + 1 })).map((entry) => ({
        ...withoutMessageSnapshot(entry),
        source: "group" as const,
        groupId: row.groupId,
        groupName: row.name,
        groupDeleted: false,
      })),
    ),
  );
  const buried = tombstones.map((tombstone) =>
    tombstone.audit
      .filter((entry) => inWindow(entry, query))
      .map((entry) => ({
        ...withoutMessageSnapshot(entry),
        source: "group" as const,
        groupId: tombstone.groupId,
        groupName: tombstone.name,
        groupDeleted: true,
      })),
  );
  const landed = rows.find((row) => row.archivedAt === null) ?? rows[0];
  return {
    items: [...live.flat(), ...buried.flat()],
    groupIds: [...rows.map((row) => row.groupId), ...tombstones.map((t) => t.groupId)],
    landedGroupId: landed?.groupId ?? null,
  };
}
