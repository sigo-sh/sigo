/**
 * useSpotBalanceList —— 用户 spot 余额行（ADR-0129 决策 4 拆细后的余额切片）。
 *
 * 三个切片各自订阅：余额数组变了不会因为 `isError` 没变而多渲一次，反之亦然。
 * 数组身份由 feed 的 `SpotAccountState` 实例持有，一帧一份——render 期零构造、零解码。
 */
import type { Address, FeedFreshness, MarketDataDemand } from "@sigla/shared-kernel";

import type { SpotBalance } from "../../../domain/entities/SpotBalance";
import { useDisplayStore } from "../market-data/useDisplaySelection";
import { useSpotAccountStore } from "./spotAccountStore";

const EMPTY: ReadonlyArray<SpotBalance> = [];

export function useSpotBalanceList(
  address: Address | undefined,
  demand: MarketDataDemand,
): {
  /** 展示集合（已剔除 `total=0 且 hold=0` 的 dust）。 */
  readonly balances: ReadonlyArray<SpotBalance>;
  readonly isLoading: boolean;
  readonly isError: boolean;
  /**
   * `spotState` 推送流的新鲜度（ADR-0324）：非 `fresh` 时余额来自 HTTP 兜底或停在最后一帧，
   * 壳据此渲染 stale / lost 态。
   */
  readonly freshness: FeedFreshness;
} {
  const store = useSpotAccountStore(address, demand);
  // 🔒 读切片也走展示闸（ADR-0130 决策 2）：帧落在**共享** store 上，另一屏还在展示时它照样在变。
  // 只 gate 订阅不 gate 读，失焦屏会跟着别人的帧一起重渲——ADR 说的「派生不跑」就落空了。
  const display = demand.display;
  const balances = useDisplayStore(store, (state) => state.account?.balances ?? EMPTY, display);
  const isLoading = useDisplayStore(store, (state) => state.isLoading, display);
  const isError = useDisplayStore(store, (state) => state.isError, display);
  const freshness = useDisplayStore(store, (state) => state.freshness, display);
  return { balances, isLoading, isError, freshness };
}
