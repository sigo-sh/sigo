/**
 * freshness：复合新鲜度取最差态，任一输入变化即通知（ADR-0324 决定 2）。
 */
import { describe, expect, it, vi } from "vitest";

import { combineFreshness, type FeedFreshness, type FreshnessSource } from "./freshness";

function manual(initial: FeedFreshness) {
  let value = initial;
  const listeners = new Set<() => void>();
  const source: FreshnessSource = {
    getSnapshot: () => value,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    source,
    set: (next: FeedFreshness) => {
      value = next;
      for (const listener of [...listeners]) listener();
    },
    get listenerCount() {
      return listeners.size;
    },
  };
}

describe("combineFreshness", () => {
  it("取最差态：一路 stale 即整体 stale，lost 压过 stale", () => {
    const perp = manual("fresh");
    const spot = manual("fresh");
    const combined = combineFreshness(perp.source, spot.source);
    expect(combined.getSnapshot()).toBe("fresh");
    perp.set("stale");
    expect(combined.getSnapshot()).toBe("stale");
    spot.set("lost");
    expect(combined.getSnapshot()).toBe("lost");
  });

  it("任一输入变化都通知；退订摘掉全部输入的监听", () => {
    const perp = manual("fresh");
    const spot = manual("fresh");
    const listener = vi.fn();
    const off = combineFreshness(perp.source, spot.source).subscribe(listener);
    perp.set("stale");
    spot.set("stale");
    expect(listener).toHaveBeenCalledTimes(2);
    off();
    expect(perp.listenerCount + spot.listenerCount).toBe(0);
  });
});
