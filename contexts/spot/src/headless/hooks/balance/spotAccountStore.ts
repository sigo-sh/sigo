/**
 * spotAccountStore —— 账户帧 feed 的 React 接入点（context 内部，不出 `.` 门）。
 *
 * 每个细粒度余额 hook 都经这里取 store 并 retain：refcount 保证「同一 user 只开一份订阅」
 * （HL 对 user-specific 订阅有「最多 10 个 unique user」硬上限，ADR-0008 的共享 transport
 * + refcount 必须继续成立）。派生与合帧都在 feed 里做完了，这一层只做订阅与切片。
 */
import { useEffect } from "react";
import { createStore, type StoreApi } from "zustand/vanilla";

import type { Address, FeedView, MarketDataDemand } from "@sigla/shared-kernel";

import type { SpotAccountFeedState } from "../../../infrastructure/account/spotAccountFeed";
import { useSpotRuntime } from "../../providers/spotRuntimeSlot";

/**
 * 未登录时的空 store（身份恒定）。`isLoading: false`——「没有账户」不是「还在读」，
 * 与旧实现 `enabled: !!address` 的 React Query 语义一致。
 */
const DISCONNECTED_STORE: StoreApi<SpotAccountFeedState> = createStore<SpotAccountFeedState>(
  () => ({
    account: undefined,
    snapshot: undefined,
    isLoading: false,
    isError: false,
    freshness: "stale",
  }),
);

/**
 * 取该地址的账户帧 store，并按需求 retain（ADR-0130）：`data:false` 不 retain（refcount 归零即退订），
 * `display:false` 则订阅照旧、只是不合帧（要数据不要渲染）。
 * 只想声明需求、不读值的调用方（下单票据）直接调它并丢弃返回值。
 */
export function useSpotAccountStore(
  address: Address | undefined,
  demand: MarketDataDemand,
): FeedView<SpotAccountFeedState> {
  const feed = useSpotRuntime().accountFeed;
  const { data, display } = demand;
  // 两份持有分两个 effect（同 useMarketMid）：display 塞进同一个 effect 的依赖，翻转时先 cleanup
  // 再 retain，唯一持有者会让 refs 瞬间归零——账户 feed 无宽限期，WS 当场退订重订（SIGLA-1444）。
  useEffect(
    () => (address && data ? feed.retain(address, { display: false }) : undefined),
    [feed, address, data],
  );
  useEffect(
    () => (address && data && display ? feed.retain(address) : undefined),
    [feed, address, data, display],
  );
  return address ? feed.storeFor(address) : DISCONNECTED_STORE;
}
