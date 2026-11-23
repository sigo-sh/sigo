export interface DisplaySnapshotSource<T> {
  readonly getSnapshot: () => T;
  readonly subscribe: (listener: () => void) => () => void;
}

export interface DisplayPublisher<T> extends DisplaySnapshotSource<T> {
  readonly publish: (snapshot: T, immediate?: boolean) => void;
  readonly cancelPending: () => void;
  readonly dispose: () => void;
}

/**
 * 只接受可替代的完整展示快照，事件归约必须由调用方先完成。
 * 常态下一任务及时交付，合并本任务内完整快照；高负载最多主动等待 100ms。
 * 一个待发布值、一个 timer；后续输入不改变首次截止，编辑可立即发布并撤销旧任务。
 */
export function createDisplayPublisher<T>(
  initial: T,
  options: { readonly now?: () => number } = {},
): DisplayPublisher<T> {
  const now = options.now ?? (() => performance.now());
  const listeners = new Set<() => void>();
  let snapshot = initial;
  let pending = initial;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deliveryCost = 0;
  let live = true;

  const deliver = () => {
    timer = undefined;
    if (!live || Object.is(snapshot, pending)) return;
    snapshot = pending;
    const started = now();
    try {
      for (const listener of [...listeners]) listener();
    } finally {
      deliveryCost = Math.max(0, now() - started);
    }
  };
  const cancelPending = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    pending = snapshot;
  };

  return {
    getSnapshot: () => snapshot,
    cancelPending,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    publish: (next, immediate = false) => {
      if (!live) return;
      if (Object.is(next, snapshot)) {
        cancelPending();
        return;
      }
      pending = next;
      if (immediate) {
        if (timer !== undefined) clearTimeout(timer);
        deliver();
      } else if (timer === undefined) {
        const wait = deliveryCost > 8 ? Math.min(deliveryCost, 100) : 0;
        timer = setTimeout(deliver, wait);
      }
    },
    dispose: () => {
      live = false;
      cancelPending();
      listeners.clear();
    },
  };
}
