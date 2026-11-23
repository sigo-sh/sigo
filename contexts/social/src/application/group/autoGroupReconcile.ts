// 自动群对账（ADR-0280 §5，PRD §I，SIGLA-2300）：一轮里读一次 HL 市场快照，对每个已落地的自动群推进生命周期。
// 对账只推进状态、不改已有绑定；唯一会写绑定的是 recurring 系列的新一期（ADR-0280 §1「每期新市场自动绑到系列群」）。
//
// 落点分工（PRD §I）：这里算「此刻还有没有可交易的市场」并把推进交给群 DO；宽限起点、归档 / 复活与投影刷新
// 都在群 DO 自己的事务里完成。归档满 1 年的群由这里触发删除（R2 前缀 + 群 DO + D1 登记 / 投影）。
import { AUTO_GROUP_RETENTION_MS } from "../../domain/group/autoGroupLifecycle";
import {
  groupMarketTradable,
  recurringSeriesMarkets,
  type GroupMarketUniverse,
} from "../../domain/group/groupMarketBinding";
import {
  preserveGroupTombstone,
  type GroupTombstoneDependencies,
} from "./management/groupRetention";

/** 一个已落地的自动群（D1 登记 + 未关闭的绑定）。 */
export interface LandedAutoGroup {
  readonly groupKey: string;
  readonly groupId: string;
  readonly origin: "asset" | "outcome";
  /** 未关闭绑定的市场引用（`perp:` / `spot:` / `outcome:`）。 */
  readonly bindings: readonly string[];
}

/** 归档满保留期、待删除的群。 */
export interface ExpiredAutoGroup {
  readonly groupKey: string;
  readonly groupId: string;
}

export interface AutoGroupReconcileRegistry {
  /** 全部已落地的自动群（按群键排序，绑定按市场引用排序）。 */
  landedGroups(): Promise<readonly LandedAutoGroup[]>;
  /** 追加绑定（已有未关闭绑定的市场不动：绑定是粘性的）。 */
  bind(groupKey: string, marketRefs: readonly string[], now: string): Promise<void>;
  /** 关闭一个 outcome 群的全部未关闭绑定（归档时；HL 复用同一 id 时解析出新群）。 */
  closeBindings(groupKey: string, now: string): Promise<void>;
  /** 归档的 question / standalone 群退休群键（同一 id 复用会落地新群）；recurring 系列群不退休。 */
  retire(groupKey: string, now: string): Promise<void>;
  /** 归档满保留期的自动群（至多 `limit` 个，最老的优先）。 */
  expiredGroups(cutoff: string, limit: number): Promise<readonly ExpiredAutoGroup[]>;
  /** 删除 D1 里的自动群登记、绑定与两份投影行（R2 与群 DO 由壳清）。 */
  forgetGroup(groupKey: string, groupId: string): Promise<void>;
}

export interface AutoGroupReconcileHost {
  /** 群 DO 在自己的事务里推进生命周期并刷新投影；返回这一轮是否归档 / 复活。 */
  advanceLifecycle(
    groupId: string,
    input: {
      readonly anyTradable: boolean;
      readonly hasBindings: boolean;
      readonly nowMs: number;
    },
  ): Promise<{ readonly archived: boolean; readonly revived: boolean }>;
  /** 群 DO 清掉自己的存储（先给全部成员投递「已不是成员」的收件箱投影，投递完再删）。 */
  purge(groupId: string): Promise<void>;
}

export interface AutoGroupReconcileDependencies {
  readonly registry: AutoGroupReconcileRegistry;
  readonly host: AutoGroupReconcileHost;
  /** 一轮只读一次的市场快照（实现方按 isolate 缓存）。 */
  readonly universe: () => Promise<GroupMarketUniverse>;
  /** 删除群在 R2 的全部对象（归档段 / 图片前缀）；桶没绑 = 没有对象可删。 */
  readonly purgeObjects?: (groupId: string) => Promise<void>;
  /** 清空群 DO 前写墓碑（ADR-0279 §4 审计保留 1 年，SIGLA-2345）；墓碑清理归自建群保留期作业。 */
  readonly tombstones?: Pick<GroupTombstoneDependencies, "snapshot" | "save">;
}

/** 一轮对账的结果（只用于日志与测试断言）。 */
export interface AutoGroupReconcileResult {
  readonly archived: number;
  readonly revived: number;
  readonly bound: number;
  readonly purged: number;
}

/** 一次对账最多删几个到期群：删除要逐成员投递收件箱投影，按批摊开。 */
export const AUTO_GROUP_PURGE_PER_RUN = 20;

/**
 * 对账一轮。顺序：先给 recurring 系列群补新一期的绑定（否则新一期不在判据里，系列群会被误判「无在架期」），
 * 再逐群推进生命周期（outcome 群归档时关绑定），最后删归档满 1 年的群。
 */
export async function reconcileAutoGroups(
  deps: AutoGroupReconcileDependencies,
  nowMs: number,
): Promise<AutoGroupReconcileResult> {
  const now = new Date(nowMs).toISOString();
  const universe = await deps.universe();
  const groups = await deps.registry.landedGroups();
  const bindings = new Map<string, Set<string>>(
    groups.map((group) => [group.groupKey, new Set(group.bindings)]),
  );

  // recurring 系列：已落地但这一期还没有未关闭绑定的市场补一条（不碰已有绑定）。
  const freshSeriesBindings = new Map<string, string[]>();
  for (const { groupKey, marketRef } of recurringSeriesMarkets(universe)) {
    const existing = bindings.get(groupKey);
    if (existing === undefined || existing.has(marketRef)) continue;
    existing.add(marketRef);
    freshSeriesBindings.set(groupKey, [...(freshSeriesBindings.get(groupKey) ?? []), marketRef]);
  }
  let bound = 0;
  for (const [groupKey, marketRefs] of freshSeriesBindings) {
    await deps.registry.bind(groupKey, marketRefs, now);
    bound += marketRefs.length;
  }

  let archived = 0;
  let revived = 0;
  for (const group of groups) {
    const active = bindings.get(group.groupKey) ?? new Set<string>();
    const outcome = await deps.host.advanceLifecycle(group.groupId, {
      anyTradable: [...active].some((marketRef) => groupMarketTradable(universe, marketRef)),
      hasBindings: active.size > 0,
      nowMs,
    });
    if (outcome.archived) {
      archived += 1;
      // outcome 群归档即关闭绑定；question / standalone 连群键一起退休，HL 复用同一 id 时落地新群（ADR-0280 §5）。
      if (group.origin === "outcome") {
        await deps.registry.closeBindings(group.groupKey, now);
        if (!group.groupKey.startsWith("outcome:recurring:"))
          await deps.registry.retire(group.groupKey, now);
      }
    }
    if (outcome.revived) revived += 1;
  }

  // 保留期：归档满 1 年的自动群删除（含 R2 前缀）。先让群 DO 扇出收件箱移除，再删 D1 登记。
  const expired = await deps.registry.expiredGroups(
    new Date(nowMs - AUTO_GROUP_RETENTION_MS).toISOString(),
    AUTO_GROUP_PURGE_PER_RUN,
  );
  let purged = 0;
  for (const group of expired) {
    await preserveGroupTombstone(deps.tombstones, group.groupId, now);
    await deps.purgeObjects?.(group.groupId);
    await deps.host.purge(group.groupId);
    await deps.registry.forgetGroup(group.groupKey, group.groupId);
    purged += 1;
  }

  return { archived, revived, bound, purged };
}
