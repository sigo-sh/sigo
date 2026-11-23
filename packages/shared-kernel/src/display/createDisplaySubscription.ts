import type { DisplaySnapshotSource } from "./createDisplayPublisher";

/** 每个显示使用者仅保留最后画面；暂停时不监听、不排队，恢复读取源的完整最新快照。 */
export function createDisplaySubscription<T>(source: DisplaySnapshotSource<T>) {
  let snapshot = source.getSnapshot();
  let active = true;
  let off: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const refresh = () => {
    if (!active || listeners.size === 0) return;
    const next = source.getSnapshot();
    if (Object.is(snapshot, next)) return;
    snapshot = next;
    for (const listener of [...listeners]) listener();
  };
  const synchronize = () => {
    if (!active || listeners.size === 0) {
      off?.();
      off = undefined;
    } else if (!off) {
      off = source.subscribe(refresh);
      refresh();
    }
  };
  return {
    getSnapshot: () => snapshot,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      synchronize();
      return () => {
        listeners.delete(listener);
        synchronize();
      };
    },
    setActive: (value: boolean) => {
      active = value;
      synchronize();
    },
  };
}
