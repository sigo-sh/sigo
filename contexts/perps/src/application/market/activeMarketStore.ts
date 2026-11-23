/**
 * activeMarket store —— perps「当前活跃市场」的 canonical 真值（ADR-0018）。
 *
 * 平台中立：只存 canonical coin 字符串，不依赖任何 web 路由概念。React-free
 * （application 层），UI 经 `useStore(store, selector)` 订阅，web 端由 app 壳的
 * `useTradePairUrlSync` 把它和 URL 双向同步、native 端同一 store 当真值不挂 adapter。
 */
import { createStore, type StoreApi } from "zustand/vanilla";

/** 出向反射意图：用户主动切币进历史（push）、自愈纠正不留历史（replace）。 */
export type SelectIntent = "push" | "replace";

export interface ActiveMarketState {
  /** canonical 选中 coin（null = 尚未种子，由 web adapter / native 入口种）。 */
  readonly coin: string | null;
  /** 本次 coin 变化的反射意图，与 coin 原子同写，供 web adapter 决定 push/replace。 */
  readonly intent: SelectIntent;
}

export interface ActiveMarketStore {
  readonly store: StoreApi<ActiveMarketState>;
  /** 唯一写入口：切到 coin；`replace` 标记自愈纠正（默认用户主动 → push）。 */
  selectMarket: (coin: string, opts?: { replace?: boolean }) => void;
}

/** 造一份独立的 activeMarket store（测试用隔离实例；app 用下方 singleton）。 */
export function createActiveMarketStore(): ActiveMarketStore {
  const store = createStore<ActiveMarketState>(() => ({ coin: null, intent: "push" }));

  function selectMarket(coin: string, opts?: { replace?: boolean }): void {
    if (store.getState().coin === coin) return; // 等值 no-op，防 store↔URL 回环
    store.setState({ coin, intent: opts?.replace ? "replace" : "push" });
  }

  return { store, selectMarket };
}

/** 默认活跃市场（perps 领域不变量；app 的 URL helper 由此 re-export）。 */
export const DEFAULT_PERP_COIN = "ETH";

const singleton = createActiveMarketStore();
/** app/perps 共享的 activeMarket store 单例（canonical 真值）。 */
export const activeMarketStore = singleton.store;
/** 唯一写入口（绑定单例）。 */
export const selectMarket = singleton.selectMarket;

/**
 * 命令式订阅 coin 变化（只读视图，写仍只走 selectMarket）。供 web URL adapter 的出向
 * 用：只对「store 变化事件」反应、回调内读最新 state，绕开 React render 闭包 stale。
 */
export function subscribeActiveMarket(listener: (state: ActiveMarketState) => void): () => void {
  return singleton.store.subscribe(listener);
}
