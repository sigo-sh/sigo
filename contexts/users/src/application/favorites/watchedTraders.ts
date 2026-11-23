// 收藏交易员（SIGLA-2107，ADR-0251）：逐项收藏里的 trader 类型在本机的键集合（React-free）。
//
// 与 Perp / Spot / Outcome 收藏同一套接线：store 只持有键集合，游客写本机、登录后由同步控制器把
// 用户的云端集合投影进来（ADR-0205）。两壳共用；键 = 小写完整 0x 地址，对方不可见。
// 订阅读口（`useWatchedTraders` / `useIsWatchedTrader`）在 `headless/stores/watchedTraders`；写入口
// `toggleWatchedTrader` 是普通函数，壳的事件回调经 `/shell` 调。
import { createLocalKeySetStore } from "@sigla/shared-kernel";

import { isTraderFavoriteKey } from "../../domain/favorites/favorites.types";

/** 游客集合在本机存储里的 key（与其它收藏同类）。 */
export const WATCHED_TRADERS_STORAGE_KEY = "sigla-trader-favorites-v1";

export const watchedTradersStore = createLocalKeySetStore(WATCHED_TRADERS_STORAGE_KEY);

/** 规范化为可收藏的交易员键；不是完整小写地址时返回 null（不把半截输入写进收藏）。 */
export function watchedTraderKey(address: string): string | null {
  const normalized = address.trim().toLowerCase();
  return isTraderFavoriteKey(normalized) ? normalized : null;
}

/** Watch / Unwatch 一个交易员；非完整地址直接忽略。 */
export function toggleWatchedTrader(address: string): void {
  const key = watchedTraderKey(address);
  if (key !== null) watchedTradersStore.getState().toggle(key);
}
