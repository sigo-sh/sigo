import { createStore, type StoreApi } from "zustand/vanilla";

export type SelectIntent = "push" | "replace";

export interface ActiveSpotMarketState {
  /**
   * 活跃市场的**定位串**（URL coin 段：显示名 pair / `@NNN` / 兼容的 L1 名 pair），经
   * `resolveSpotMarketLocator` 解析为唯一市场；reconciler 把非规范形改写为规范形（ADR-0167）。
   */
  readonly coin: string;
  readonly intent: SelectIntent;
}

export interface ActiveSpotMarketStore {
  readonly store: StoreApi<ActiveSpotMarketState>;
  selectMarket: (coin: string, opts?: { replace?: boolean }) => void;
  subscribeActiveSpotMarket: (listener: (state: ActiveSpotMarketState) => void) => () => void;
}

/** 默认 spot 定位串（显示名 pair，两网都解析得到）。 */
export const DEFAULT_SPOT_COIN = "HYPE/USDC";

export function createActiveSpotMarketStore(): ActiveSpotMarketStore {
  const store = createStore<ActiveSpotMarketState>(() => ({
    coin: DEFAULT_SPOT_COIN,
    intent: "push",
  }));

  function selectMarket(coin: string, opts?: { replace?: boolean }): void {
    if (store.getState().coin === coin) return;
    store.setState({ coin, intent: opts?.replace ? "replace" : "push" });
  }

  function subscribeActiveSpotMarket(listener: (state: ActiveSpotMarketState) => void): () => void {
    return store.subscribe((state) => listener(state));
  }

  return { store, selectMarket, subscribeActiveSpotMarket };
}

const singleton = createActiveSpotMarketStore();
export const activeSpotMarketStore = singleton.store;
/**
 * 切活跃 spot 市场的写口（定位串；`replace` 意图供壳的 URL 投影走 replace）。稳定的 store writer，
 * 回调 / 行内导航里直接调（壳经 `/shell`）；定位串的规范化归 reconciler。
 */
export const selectSpotMarket = singleton.selectMarket;
export const subscribeActiveSpotMarket = singleton.subscribeActiveSpotMarket;
