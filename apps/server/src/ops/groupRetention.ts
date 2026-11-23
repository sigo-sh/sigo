/**
 * 自建群保留期删除的壳装配（ADR-0278 §9，SIGLA-2308）：`scheduled` 每 5 分钟一轮。
 * 用例在 `@sigla/social/server`（`purgeExpiredUserGroups`）：挑归档满 30 天的自建群，删 R2 前缀、群 DO 与 D1 投影。
 * 自动群的 1 年保留期归 `autoGroupReconcile`，两条作业互不重叠。
 */
import {
  createD1GroupRetention,
  createD1GroupTombstoneStore,
  purgeExpiredUserGroups,
} from "@sigla/social/server";

import type { Env } from "../bindings";
import { deleteGroupObjects } from "./groupObjects";

/** 跑一轮自建群保留期删除；缺绑定（本地未配 SOCIAL_DB / SOCIAL_GROUP）→ 跳过。 */
export async function runUserGroupRetention(
  env: Env,
  nowMs: number,
): Promise<{ readonly purged: number } | null> {
  const db = env.SOCIAL_DB;
  const groups = env.SOCIAL_GROUP;
  if (!db || !groups) return null;
  const bucket = env.SOCIAL_GROUP_BUCKET;
  const session = db.withSession("first-primary");
  const tombstones = createD1GroupTombstoneStore(session);
  return purgeExpiredUserGroups(
    {
      registry: createD1GroupRetention(session),
      host: { purge: (groupId) => groups.getByName(groupId).purge() },
      // 清空群 DO 前留墓碑（SIGLA-2345，ADR-0279 §4 审计保留 1 年）。
      tombstones: {
        snapshot: (groupId) => groups.getByName(groupId).opsTombstone(),
        save: (snapshot, deletedAt) => tombstones.save(snapshot, deletedAt),
        prune: (cutoff) => tombstones.prune(cutoff),
      },
      ...(bucket === undefined
        ? {}
        : { purgeObjects: (groupId: string) => deleteGroupObjects(bucket, groupId) }),
    },
    nowMs,
  );
}
