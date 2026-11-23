/**
 * 自动群对账的壳装配（ADR-0280 §5，PRD §I，SIGLA-2300）：`scheduled` 每 5 分钟一轮。
 *
 * 用例在 `@sigla/social/server`（`reconcileAutoGroups`）：读一次 HL 市场快照 → 给 recurring 系列补新一期绑定 →
 * 逐群把「此刻还有没有可交易市场」交给群 DO 推进生命周期 → 删归档满 1 年的群（R2 前缀 + 群 DO + D1 登记）。
 * 这里只负责把 D1 / DO / R2 三个绑定接起来；HL 读经 `groupMarketUniverse` 的 isolate 缓存。
 */
import {
  createD1AutoGroupReconcile,
  createD1GroupTombstoneStore,
  reconcileAutoGroups,
  type AutoGroupReconcileResult,
} from "@sigla/social/server";

import type { Env } from "../bindings";
import { cachedGroupMarketUniverse } from "../routes/social/groupMarketUniverse";
import { traderNetwork } from "../routes/users/traderSearchRuntime";
import { deleteGroupObjects } from "./groupObjects";

/**
 * 跑一轮对账。缺绑定（本地未配 SOCIAL_DB / SOCIAL_GROUP）→ null（跳过）；HL 读失败向上抛，由调用方记日志，
 * 下一轮再来——不把读失败当「全部不可交易」推进状态。
 */
export async function runAutoGroupReconcile(
  env: Env,
  nowMs: number,
): Promise<AutoGroupReconcileResult | null> {
  const db = env.SOCIAL_DB;
  const groups = env.SOCIAL_GROUP;
  if (!db || !groups) return null;
  const bucket = env.SOCIAL_GROUP_BUCKET;
  const network = traderNetwork(env);
  const session = db.withSession("first-primary");
  const tombstones = createD1GroupTombstoneStore(session);
  return reconcileAutoGroups(
    {
      registry: createD1AutoGroupReconcile(session),
      host: {
        advanceLifecycle: (groupId, input) => groups.getByName(groupId).advanceLifecycle(input),
        purge: (groupId) => groups.getByName(groupId).purge(),
      },
      // 清空群 DO 前留墓碑（SIGLA-2345，ADR-0279 §4 审计保留 1 年）；墓碑清理归自建群保留期作业。
      tombstones: {
        snapshot: (groupId) => groups.getByName(groupId).opsTombstone(),
        save: (snapshot, deletedAt) => tombstones.save(snapshot, deletedAt),
      },
      universe: () => cachedGroupMarketUniverse(network, nowMs),
      ...(bucket === undefined
        ? {}
        : { purgeObjects: (groupId: string) => deleteGroupObjects(bucket, groupId) }),
    },
    nowMs,
  );
}
