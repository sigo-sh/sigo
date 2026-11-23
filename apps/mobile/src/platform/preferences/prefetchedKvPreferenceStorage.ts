import { kvStore } from "../storage/kvStore";

type AsyncKvStore = Pick<typeof kvStore, "getItem" | "setItem">;

/**
 * context 偏好 store 收的同步 storage 契约（`VaultsPreferenceStorage` / `LeaderboardPreferenceStorage` 同形）。
 * 本壳只出这一份结构，各 context 的注入点按结构收。
 */
export interface PrefetchedPreferenceStorage {
  readonly getItem: (key: string) => string | null;
  readonly setItem: (key: string, value: string) => void;
  readonly subscribe: (key: string, onChange: () => void) => () => void;
  /**
   * 预取键的唯一入口：context 的 `bind*PreferenceStorage` 注入时按自己的键清单调用（键名不出 context），
   * 异步读回后通知订阅方；已预取过的键不重读。
   */
  readonly preload: (keys: readonly string[]) => void;
}

/**
 * Mobile 壳的 context 偏好 storage，落 `expo-sqlite/kv-store`（ADR-0125）。
 *
 * 契约是同步的（context 偏好 hook 走 `useSyncExternalStore`，每次 snapshot 直读），但本壳的同步读
 * `getItemSync` 按 ADR-0125 决策 3 收窄在两处、不为偏好开第三处——故走**内存副本 + 异步预取**：
 * context 注入时经 `preload` 异步读回自己的键，落地后经 `subscribe` 通知消费方重读；写先改内存、再异步写穿回库。
 * 预取在启动期（`RootLayout` 模块求值）发起，远早于用户进到对应屏，首帧落默认值的窗口只在冷启瞬间。
 * 用户在预取落地前已改过的键，以用户的写为准，不被旧值盖回。
 */
export function createPrefetchedKvPreferenceStorage(
  store: AsyncKvStore,
): PrefetchedPreferenceStorage {
  const cache = new Map<string, string | null>();
  const written = new Set<string>();
  const listeners = new Map<string, Set<() => void>>();
  const requested = new Set<string>();

  const notify = (key: string) => {
    for (const listener of listeners.get(key) ?? []) listener();
  };

  const preload = (keys: readonly string[]) => {
    for (const key of keys) {
      if (requested.has(key)) continue;
      requested.add(key);
      store
        .getItem(key)
        .then((value) => {
          if (written.has(key)) return;
          cache.set(key, value);
          notify(key);
        })
        // 读不回来就留默认值（store 侧同样退化为会话内存态），不阻断页面。
        .catch(() => undefined);
    }
  };

  return {
    preload,
    getItem: (key) => cache.get(key) ?? null,
    setItem: (key, value) => {
      written.add(key);
      cache.set(key, value);
      // 写库失败只丢跨启动持久化，本会话内存值仍在。
      store.setItem(key, value).catch(() => undefined);
    },
    subscribe: (key, onChange) => {
      const keyListeners = listeners.get(key) ?? new Set<() => void>();
      keyListeners.add(onChange);
      listeners.set(key, keyListeners);
      return () => {
        keyListeners.delete(onChange);
      };
    },
  };
}

/**
 * 全壳一份：Vault / Leaderboard / Staking / Funding Comparison 等 context 偏好（SIGLA-1323）。键各带
 * context 命名空间，同库不撞。预取键只走一条路：各 context 在自己的 `bind*PreferenceStorage` 注入时调
 * `preload` 交出键清单（键名不出 context）——注入点漏调的后果是 `getItem` 永远落 null 分支，
 * 冷启动后读不到磁盘上已写的值（SIGLA-1323 mobile 实测抓到过这个缺口）。
 */
export const mobilePreferenceStorage = createPrefetchedKvPreferenceStorage(kvStore);
