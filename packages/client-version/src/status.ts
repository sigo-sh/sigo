import type { ClientVersionUnsupported } from "./appVersion";

/**
 * 「本客户端版本已被服务端拒绝」的进程级状态（ADR-0319 §6）：传输层认出 426 后 `report`，壳的阻断界面
 *（mobile 强升页 / web 提示页 / desktop 更新框）经 `subscribe` + `snapshot` 读（React 侧用 `useSyncExternalStore`）。
 * 只进不出：一旦被拒，本次进程内不再恢复（恢复 = 升级后重启 / 刷新出新进程）。
 */
export interface ClientVersionStatus {
  readonly snapshot: () => ClientVersionUnsupported | null;
  readonly subscribe: (listener: () => void) => () => void;
  readonly report: (info: ClientVersionUnsupported) => void;
}

export function createClientVersionStatus(): ClientVersionStatus {
  let current: ClientVersionUnsupported | null = null;
  const listeners = new Set<() => void>();
  return {
    snapshot: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    report: (info) => {
      if (current !== null) return;
      current = info;
      for (const listener of listeners) listener();
    },
  };
}
