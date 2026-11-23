// 「最近看过」本机存储的状态机（SIGLA-2105 / 2111；SIG-159 两壳合一）：最多 10 条、按 userId / 地址去重，
// 不同步、不进 React Query 缓存。React-free 的外部 store（`subscribe` / `getSnapshot` 喂 `useSyncExternalStore`）；
// 合并 / 解析规则在 `recentTraders.ts`，这里只管水合时机与写回，**存储后端**由壳经 `RecentTradersStorage` 端口注入
// （web = localStorage + 多标签页 storage 事件，mobile = kvStore 异步单门）。
import { mergeRecentTrader, parseRecentTraders, type RecentTrader } from "./recentTraders";

export interface RecentTradersStorage {
  /** 读原始串；失败 / 无记录返回 null。 */
  read(): Promise<string | null> | string | null;
  write(raw: string): Promise<void> | void;
  remove(): Promise<void> | void;
  /** 可选：别处（如别的浏览器标签页）改了存储时回调新值；返回取消订阅。 */
  watch?(onChange: (raw: string | null) => void): () => void;
}

export interface RecentTradersStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => readonly RecentTrader[];
  /** 记一条最近看过：同 userId / 同地址的旧记录合并到最前，并写回本机。 */
  readonly record: (entry: RecentTrader) => Promise<void>;
  /** Clear recent：只清「最近看过」，关注 / 收藏不动。 */
  readonly clear: () => Promise<void>;
}

export function createRecentTradersStore(storage: RecentTradersStorage): RecentTradersStore {
  let snapshot: readonly RecentTrader[] = [];
  let hydrated = false;
  let hydration: Promise<void> | null = null;
  let unwatch: (() => void) | null = null;
  const listeners = new Set<() => void>();

  const emit = (): void => {
    for (const listener of listeners) listener();
  };

  /** 首次订阅 / 写入前读一次盘；失败按空列表处理，不阻断浏览。 */
  const hydrate = async (): Promise<void> => {
    if (hydrated) return;
    hydration ??= (async () => {
      try {
        snapshot = parseRecentTraders(await storage.read());
      } catch {
        snapshot = [];
      }
      hydrated = true;
      emit();
    })();
    await hydration;
  };

  const startWatching = (): void => {
    if (unwatch !== null || storage.watch === undefined) return;
    unwatch = storage.watch((raw) => {
      snapshot = parseRecentTraders(raw);
      hydrated = true;
      emit();
    });
  };

  return {
    subscribe(listener) {
      startWatching();
      listeners.add(listener);
      void hydrate();
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => snapshot,
    async record(entry) {
      await hydrate();
      snapshot = mergeRecentTrader(snapshot, entry);
      emit();
      try {
        await storage.write(JSON.stringify(snapshot));
      } catch {
        // 本机记录写失败不影响页面；下次进入会再尝试。
      }
    },
    async clear() {
      await hydrate();
      snapshot = [];
      emit();
      try {
        await storage.remove();
      } catch {
        // 删不掉时内存里已经清空；下次写入会覆盖。
      }
    },
  };
}
