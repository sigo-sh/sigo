/**
 * freshness — 实时数据新鲜度契约（ADR-0324 决定 1）。
 *
 * 三态：
 * - `fresh`：连接在线，且周期 channel 距末帧 ≤ `staleAfterMs`（事件 channel：订阅已确认）；
 * - `stale`：连接重连中，或周期 channel 超时未到帧（含已订阅但首帧迟迟不到）；
 * - `lost`：连接离线，或 channel 非瞬时失效。
 *
 * 时钟在 transport，每条 raw channel key 一份（`HyperliquidTransport.freshnessOf`）；feed 只转述。
 * 本文件零依赖：hl-acl 与 feeds 两边都引它，不成环。
 */

export type FeedFreshness = "fresh" | "stale" | "lost";

/** 某条数据源的新鲜度订阅面；形状对齐 `useSyncExternalStore`。 */
export interface FreshnessSource {
  readonly getSnapshot: () => FeedFreshness;
  readonly subscribe: (listener: () => void) => () => void;
}

const RANK: Readonly<Record<FeedFreshness, number>> = { fresh: 0, stale: 1, lost: 2 };

/**
 * 恒 `fresh` 的源：没接 transport 的 feed（单测、非 HL 源）的缺省值。生产装配必须传真源——
 * 缺省只是让「不关心新鲜度」的调用方不必造假源，不是「数据一定新鲜」的断言。
 */
export const ALWAYS_FRESH: FreshnessSource = {
  getSnapshot: () => "fresh",
  subscribe: () => () => undefined,
};

/** 复合读取各输入的最差态（`lost` > `stale` > `fresh`）；无输入视为 `fresh`。 */
export function worstFreshness(...values: ReadonlyArray<FeedFreshness>): FeedFreshness {
  let worst: FeedFreshness = "fresh";
  for (const value of values) if (RANK[value] > RANK[worst]) worst = value;
  return worst;
}

/**
 * 复合新鲜度源：读各输入的最差态，任一输入变化即通知（ADR-0324 决定 2「复合读取最差态」）。
 * 一份数据由多条 raw channel 拼成时用它（perps 摘要 = `clearinghouseState` + `spotState`）——
 * 一路断流就整体不新鲜，另一路的帧续不了它的命。
 */
export function combineFreshness(...sources: ReadonlyArray<FreshnessSource>): FreshnessSource {
  return {
    getSnapshot: () => worstFreshness(...sources.map((source) => source.getSnapshot())),
    subscribe: (listener) => {
      const offs = sources.map((source) => source.subscribe(listener));
      return () => offs.forEach((off) => off());
    },
  };
}
