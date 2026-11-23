// 自建群的保留期删除（ADR-0278 §9，SIGLA-2308）：解散 = 归档，30 天后删除群 DO、R2 前缀与 D1 投影。
// 自动群走 1 年保留期（`autoGroupReconcile`），两条作业互不重叠：这里只挑 `origin = 'user'` 的归档群。
// 清空群 DO 前先写墓碑（它是谁 + 群治理审计，ADR-0279 §4 保留 1 年，SIGLA-2345），墓碑满 1 年在这里一并清。
import { GROUP_OPS_TOMBSTONE_RETENTION_MS } from "../../../domain/group/moderation/groupOps";
import type { GroupTombstoneSnapshot } from "../moderation/groupOps";

/** 自建群解散后的保留期（ADR-0278 §9）。 */
export const USER_GROUP_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

/** 一轮最多删几个群：删除要逐成员投递收件箱投影，按批摊开。 */
export const USER_GROUP_PURGE_PER_RUN = 20;

/** 归档满保留期的自建群。 */
export interface ExpiredUserGroup {
  readonly groupId: string;
}

/** 自建群保留期作业的 D1 端口（ADR-0278 §9，SIGLA-2308）。 */
export interface GroupRetentionRegistry {
  /** 归档时刻早于 cutoff 的自建群（最老的优先）。 */
  expiredUserGroups(cutoff: string, limit: number): Promise<readonly ExpiredUserGroup[]>;
  /** 删除群目录与成员投影行（群 DO 与 R2 由壳清）。 */
  forgetGroup(groupId: string): Promise<void>;
}

/** 墓碑端口（SIGLA-2345）：群 DO 出快照，D1 存 / 清。 */
export interface GroupTombstoneDependencies {
  readonly snapshot: (groupId: string) => Promise<GroupTombstoneSnapshot | null>;
  readonly save: (snapshot: GroupTombstoneSnapshot, deletedAt: string) => Promise<void>;
  readonly prune: (cutoff: string) => Promise<void>;
}

/** 清空群 DO 前写墓碑：快照读不到（群 DO 已空）就跳过，删除照常进行。 */
export async function preserveGroupTombstone(
  tombstones: Pick<GroupTombstoneDependencies, "snapshot" | "save"> | undefined,
  groupId: string,
  deletedAt: string,
): Promise<void> {
  if (tombstones === undefined) return;
  const snapshot = await tombstones.snapshot(groupId);
  if (snapshot !== null) await tombstones.save(snapshot, deletedAt);
}

export interface GroupRetentionDependencies {
  readonly registry: GroupRetentionRegistry;
  /** 群 DO 先给全部成员投递「已不是成员」的收件箱投影，投递完再由闹钟清空存储。 */
  readonly host: { readonly purge: (groupId: string) => Promise<void> };
  /** 删除群在 R2 的全部对象（归档段 / 图片前缀）；桶没绑 = 没有对象可删。 */
  readonly purgeObjects?: (groupId: string) => Promise<void>;
  /** 墓碑（省略 = 不留墓碑，测试用）。 */
  readonly tombstones?: GroupTombstoneDependencies;
}

/** 删归档满 30 天的自建群；返回这一轮删了几个（日志与测试断言用）。 */
export async function purgeExpiredUserGroups(
  deps: GroupRetentionDependencies,
  nowMs: number,
): Promise<{ readonly purged: number }> {
  const cutoff = new Date(nowMs - USER_GROUP_RETENTION_MS).toISOString();
  const expired = await deps.registry.expiredUserGroups(cutoff, USER_GROUP_PURGE_PER_RUN);
  const deletedAt = new Date(nowMs).toISOString();
  let purged = 0;
  for (const group of expired) {
    await preserveGroupTombstone(deps.tombstones, group.groupId, deletedAt);
    await deps.purgeObjects?.(group.groupId);
    await deps.host.purge(group.groupId);
    await deps.registry.forgetGroup(group.groupId);
    purged += 1;
  }
  await deps.tombstones?.prune(new Date(nowMs - GROUP_OPS_TOMBSTONE_RETENTION_MS).toISOString());
  return { purged };
}
