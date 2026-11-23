import { describe, expect, it, vi } from "vitest";

import type { IncrementalRowEntry } from "./incrementalRows";
import { createSelectorEntryCache } from "./selectorEntryCache";

interface Entry {
  readonly key: string;
  readonly price: string;
}

function entriesOf(prices: Record<string, string>): ReadonlyArray<IncrementalRowEntry<Entry>> {
  return Object.entries(prices).map(([key, price]) => ({
    key,
    compareInputs: [price],
    project: () => ({ key, price }),
  }));
}

describe("createSelectorEntryCache", () => {
  it("未冻结：按 entry 增量投影，deps 不变就连条目都不组装", () => {
    const cache = createSelectorEntryCache<Entry>();
    const build = vi.fn(() => entriesOf({ BTC: "1", ETH: "2" }));
    const deps = [{}];

    const first = cache.read(deps, build, false);
    const second = cache.read(deps, build, false);

    expect(first?.map((entry) => entry.key)).toEqual(["BTC", "ETH"]);
    expect(second).toBe(first);
    expect(build).toHaveBeenCalledTimes(1);
  });

  it("deps 变了但行未变 ⇒ entry 同一引用（增量缓存命中）", () => {
    const cache = createSelectorEntryCache<Entry>();
    const first = cache.read([{}], () => entriesOf({ BTC: "1", ETH: "2" }), false);
    const second = cache.read([{}], () => entriesOf({ BTC: "1", ETH: "3" }), false);

    expect(second).not.toBe(first);
    expect(second?.[0]).toBe(first?.[0]);
    expect(second?.[1]).not.toBe(first?.[1]);
  });

  it("冻结：交回上一份快照，不看 deps、不组装条目", () => {
    const cache = createSelectorEntryCache<Entry>();
    const first = cache.read([{}], () => entriesOf({ BTC: "1" }), false);
    const build = vi.fn(() => entriesOf({ BTC: "9" }));

    expect(cache.read([{}], build, true)).toBe(first);
    expect(build).not.toHaveBeenCalled();
  });

  it("从未就绪过就冻结 ⇒ null（仍在加载），解冻后按同一组 deps 也会算", () => {
    const cache = createSelectorEntryCache<Entry>();
    const deps = [{}];
    const build = vi.fn(() => entriesOf({ BTC: "1" }));

    expect(cache.read(deps, build, true)).toBeNull();
    expect(build).not.toHaveBeenCalled();
    expect(cache.read(deps, build, false)?.map((entry) => entry.key)).toEqual(["BTC"]);
  });
});
