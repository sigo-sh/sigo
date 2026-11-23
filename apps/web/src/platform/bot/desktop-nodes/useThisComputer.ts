import { useSyncExternalStore } from "react";

import {
  shellAdapter,
  type DesktopNodeShell,
  type DesktopNodeShellStatus,
} from "@/platform/shell-adapter/shellAdapter";

// 「这台电脑」的本机状态（SIGLA-2248，规格 §2）：权威在桌面 main，经壳订阅；web 壳没有这一项（null）。
// 外部数据源的订阅 → useSyncExternalStore（react.md）。首次订阅时先挂监听、再取一次当前值补上。

type Store = {
  subscribe: (listener: () => void) => () => void;
  snapshot: () => DesktopNodeShellStatus | null;
};

const stores = new WeakMap<DesktopNodeShell, Store>();

function storeOf(host: DesktopNodeShell): Store {
  const existing = stores.get(host);
  if (existing !== undefined) return existing;
  let current: DesktopNodeShellStatus | null = null;
  const listeners = new Set<() => void>();
  let started = false;
  const emit = () => {
    for (const listener of listeners) listener();
  };
  const store: Store = {
    subscribe(listener) {
      listeners.add(listener);
      if (!started) {
        started = true;
        host.onStatus((status) => {
          current = status;
          emit();
        });
        host
          .status()
          .then((status) => {
            // 推送先到就以推送为准（更新）。
            current ??= status;
            emit();
          })
          // 取不到（窗口正在关）就等下一次推送。
          .catch(() => undefined);
      }
      return () => listeners.delete(listener);
    },
    snapshot: () => current,
  };
  stores.set(host, store);
  return store;
}

const NO_HOST: Store = { subscribe: () => () => undefined, snapshot: () => null };

export function useThisComputer(): {
  readonly host: DesktopNodeShell | null;
  readonly status: DesktopNodeShellStatus | null;
} {
  const host = shellAdapter().desktopNode;
  const store = host === null ? NO_HOST : storeOf(host);
  const status = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  return { host, status };
}
