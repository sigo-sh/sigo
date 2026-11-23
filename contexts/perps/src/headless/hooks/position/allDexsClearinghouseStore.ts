/**
 * allDexsClearinghouseStore —— `allDexsClearinghouseState` 账户帧 feed 的 React 接入点（context 内部，不出 `.` 门）。
 *
 * 风险读 / 持仓读都经这里取 store 并 retain：refcount 保证同一 user 只开一份订阅（HL 对 user-specific
 * 订阅有「最多 10 个 unique user」硬上限）。store 按地址共享，晚挂载的读挂载即同步拿到最新帧（SIGLA-1443）。
 */
import { useEffect } from "react";
import { createStore, type StoreApi } from "zustand/vanilla";

import type { Address, FeedView, MarketDataDemand } from "@sigla/shared-kernel";

import type { AllDexsClearinghouseFeedState } from "../../../infrastructure/all-dexs-clearinghouse/allDexsClearinghouseFeed";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";

/** 未登录时的空 store（身份恒定）。`isLoading: false`——「没有账户」不是「还在读」。 */
const DISCONNECTED_STORE: StoreApi<AllDexsClearinghouseFeedState> =
  createStore<AllDexsClearinghouseFeedState>(() => ({
    risk: undefined,
    positions: undefined,
    freshnessByDex: undefined,
    isLoading: false,
    isError: false,
    freshness: "stale",
  }));

/**
 * 取该地址的账户帧 store，并按需求 retain（ADR-0130 决策 2）：`data:false` 不 retain（refcount 归零即退订），
 * `display:false` 则订阅照旧、只是不合帧（被 sheet 盖住只停渲染，不撤订阅，ADR-0115）。
 */
export function useAllDexsClearinghouseStore(
  user: Address | undefined,
  demand: MarketDataDemand,
): FeedView<AllDexsClearinghouseFeedState> {
  const feed = usePerpsRuntime().allDexsClearinghouse;
  const { data, display } = demand;
  // 两份持有分两个 effect（同 useMarketMid）：display 塞进同一个 effect 的依赖，翻转时先 cleanup
  // 再 retain，唯一持有者会让 refs 瞬间归零——账户 feed 无宽限期，WS 当场退订重订。
  useEffect(
    () => (user !== undefined && data ? feed.retain(user, { display: false }) : undefined),
    [feed, user, data],
  );
  useEffect(
    () => (user !== undefined && data && display ? feed.retain(user) : undefined),
    [feed, user, data, display],
  );
  return user === undefined ? DISCONNECTED_STORE : feed.storeFor(user);
}
