import { describe, expect, it } from "vitest";

import { admitLoadedTools, type LoadedToolEntry } from "./loadedToolSet";

const NOW = "2026-11-14T00:00:00.000Z";
const entry = (
  tool: string,
  loadedAt: string,
  lastUsedAt: string | null = null,
): LoadedToolEntry => ({
  tool,
  loadedAt,
  lastUsedAt,
});
const admit = (
  current: readonly LoadedToolEntry[],
  incoming: readonly string[],
  options: { protectedTools?: readonly string[]; tools?: number; tokens?: number } = {},
) =>
  admitLoadedTools({
    current,
    incoming,
    protectedTools: new Set(options.protectedTools ?? []),
    tokensOf: (tool) => (tool.startsWith("big") ? 500 : 100),
    now: NOW,
    limits: { tools: options.tools ?? 3, tokens: options.tokens ?? 100_000 },
  });

describe("admitLoadedTools（ADR-0294 §6 已加载集 LRU）", () => {
  it("没满：直接加入；已在集里的不重复", () => {
    expect(admit([entry("a", "2026-11-01")], ["a", "b"])).toEqual({
      admitted: ["b"],
      evicted: [],
      rejected: [],
    });
  });

  it("个数满：淘汰最后一次调用最早的；没调用过的按加载时间", () => {
    const current = [
      entry("used-late", "2026-11-01", "2026-11-12"),
      entry("never-used", "2026-11-05"),
      entry("used-early", "2026-11-02", "2026-11-03"),
    ];
    const { admitted, evicted } = admit(current, ["x", "y"]);
    expect(admitted).toEqual(["x", "y"]);
    expect(evicted.map((evicted) => evicted.tool)).toEqual(["used-early", "never-used"]);
  });

  it("token 满：同样按 LRU 腾到放得下", () => {
    const current = [entry("old", "2026-11-01"), entry("newer", "2026-11-02")];
    const { evicted } = admit(current, ["big-tool"], { tools: 10, tokens: 650 });
    expect(evicted.map((evicted) => evicted.tool)).toEqual(["old"]);
  });

  it("本 Run 调用过的不淘汰；本次刚加载的也不淘汰", () => {
    const current = [entry("called", "2026-11-01"), entry("idle", "2026-11-02")];
    const { admitted, evicted, rejected } = admit(current, ["x", "y"], {
      protectedTools: ["called"],
    });
    expect(admitted).toEqual(["x", "y"]);
    expect(evicted.map((evicted) => evicted.tool)).toEqual(["idle"]);
    expect(rejected).toEqual([]);
  });

  it("能淘汰的全淘汰也放不下：拒绝加载，不白淘汰别的", () => {
    const current = [entry("called", "2026-11-01"), entry("idle", "2026-11-02")];
    const { admitted, evicted, rejected } = admit(current, ["big-tool"], {
      protectedTools: ["called"],
      tools: 10,
      tokens: 550,
    });
    expect(admitted).toEqual([]);
    expect(evicted).toEqual([]);
    expect(rejected).toEqual(["big-tool"]);
  });
});
