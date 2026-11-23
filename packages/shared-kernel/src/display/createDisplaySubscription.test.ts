import { describe, expect, it, vi } from "vitest";

import { createDisplaySubscription } from "./createDisplaySubscription";

describe("createDisplaySubscription", () => {
  it("暂停时释放源监听并冻结画面，恢复时只发布完整最新快照", () => {
    let snapshot = 0;
    const sourceListeners = new Set<() => void>();
    const display = createDisplaySubscription({
      getSnapshot: () => snapshot,
      subscribe: (listener) => {
        sourceListeners.add(listener);
        return () => sourceListeners.delete(listener);
      },
    });
    const listener = vi.fn();
    const off = display.subscribe(listener);

    snapshot = 1;
    for (const notify of sourceListeners) notify();
    expect(display.getSnapshot()).toBe(1);
    expect(listener).toHaveBeenCalledTimes(1);

    display.setActive(false);
    expect(sourceListeners.size).toBe(0);
    snapshot = 2;
    expect(display.getSnapshot()).toBe(1);

    display.setActive(true);
    expect(sourceListeners.size).toBe(1);
    expect(display.getSnapshot()).toBe(2);
    expect(listener).toHaveBeenCalledTimes(2);

    off();
    expect(sourceListeners.size).toBe(0);
  });
});
