// 自动群生命周期推进（ADR-0280 §5，SIGLA-2300）：纯函数。输入是群 DO 存的生命周期事实（归档时刻、宽限起点）
// 与对账算出的「此刻还有没有可交易的绑定市场」，输出要落库的新事实。存储与时序由调用方负责。
//
// 规则（asset 与 outcome 同一条状态机，区别只在能否复活）：
//  * 全部绑定市场不可交易（或已不在 HL 快照里）→ 记「首次观测到」的时刻，连续满 7 天归档；
//  * 宽限期内任一绑定市场重新可交易 → 清掉宽限，群不动；
//  * asset 群归档后任一绑定市场重新可交易 → 同一个群复活（历史与成员都在）；
//  * question / standalone 群归档即终态：归档时绑定已关闭（ADR-0280 §5），HL 复用同一 id 时解析出新群；
//    recurring 系列群随新一期上市复活。旧群只等保留期满删除。
// 「赛后期」与 recurring 的「无在架期」都落在这条状态机上：结算 / 最后一期下架 = 首次观测到全部绑定不可交易。
//
// HL 没有上架 / 下架 / 结算推送，只能读快照（meta / allPerpMetas / spotMeta / outcomeMeta）：
// https://hyperliquid.gitbook.io/hyperliquid-docs/hyperliquid-improvement-proposals-hips/hip-3-builder-deployed-perpetuals

/** 宽限期：全部绑定市场连续不可交易满 7 天才归档（ADR-0280 §5）。 */
export const AUTO_GROUP_GRACE_MS = 7 * 86_400_000;

/** 归档后的保留期：满 1 年删除（含 R2 前缀，ADR-0280 §5）。 */
export const AUTO_GROUP_RETENTION_MS = 365 * 86_400_000;

/** 群 DO 里存的生命周期事实（毫秒；null = 没有）。 */
export interface AutoGroupLifecycleState {
  readonly archivedAtMs: number | null;
  /** 「首次观测到全部绑定市场不可交易」的时刻（asset 下架宽限 / outcome 赛后期起点）。 */
  readonly untradableSinceMs: number | null;
}

export interface AutoGroupLifecycleInput extends AutoGroupLifecycleState {
  /** 归档后能否复活：asset 群可以；outcome 的 question / standalone 不行，recurring 系列群可以（新一期）。 */
  readonly canRevive: boolean;
  /** 此刻至少有一个绑定市场可交易。 */
  readonly anyTradable: boolean;
  /** 还有未关闭的绑定（outcome 群归档后绑定被关闭 → false，不会误复活）。 */
  readonly hasBindings: boolean;
  readonly nowMs: number;
}

export interface AutoGroupLifecycleStep extends AutoGroupLifecycleState {
  /** 落库值变了（含宽限起点的首次记录 / 清除）。 */
  readonly changed: boolean;
  readonly archivedNow: boolean;
  readonly revivedNow: boolean;
}

const unchanged = (
  archivedAtMs: number | null,
  untradableSinceMs: number | null,
  changed = false,
): AutoGroupLifecycleStep => ({
  archivedAtMs,
  untradableSinceMs,
  changed,
  archivedNow: false,
  revivedNow: false,
});

/**
 * 推进一个群的生命周期一步。幂等：同一份输入重复跑，第二次 `changed = false`。
 * `hasBindings = false` 的 active 群（运营拆光了绑定）不归档也不记宽限——没有判据就不推进。
 */
export function autoGroupLifecycleStep(input: AutoGroupLifecycleInput): AutoGroupLifecycleStep {
  if (input.archivedAtMs !== null) {
    // question / standalone 群归档即终态：绑定已关闭，新市场归新群（ADR-0280 §5）；
    // asset 群与 recurring 系列群可以复活（同一个群，历史与成员都在）。
    if (!input.canRevive || !input.anyTradable || !input.hasBindings)
      return unchanged(input.archivedAtMs, null, input.untradableSinceMs !== null);
    return {
      archivedAtMs: null,
      untradableSinceMs: null,
      changed: true,
      archivedNow: false,
      revivedNow: true,
    };
  }
  if (input.anyTradable || !input.hasBindings)
    return unchanged(null, null, input.untradableSinceMs !== null);
  const since = input.untradableSinceMs ?? input.nowMs;
  if (input.nowMs - since >= AUTO_GROUP_GRACE_MS)
    return {
      archivedAtMs: input.nowMs,
      untradableSinceMs: null,
      changed: true,
      archivedNow: true,
      revivedNow: false,
    };
  return {
    archivedAtMs: null,
    untradableSinceMs: since,
    changed: since !== input.untradableSinceMs,
    archivedNow: false,
    revivedNow: false,
  };
}
