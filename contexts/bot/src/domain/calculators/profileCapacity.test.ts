import { describe, expect, it } from "vitest";

import {
  profileUsageOf,
  profileUsedPercent,
  profileWriteFits,
  withinProfileLimits,
} from "./profileCapacity";

describe("画像额度（ADR-0242 §13）", () => {
  it("两个上限同时生效：50 条，或正文合计 3.5K token（CJK 估算）", () => {
    const fifty = Array.from({ length: 50 }, (_, i) => `fact ${String(i)}`);
    expect(withinProfileLimits(profileUsageOf(fifty))).toBe(true);
    expect(withinProfileLimits(profileUsageOf([...fifty, "x"]))).toBe(false);
    const cjk = Array.from({ length: 25 }, () => "长".repeat(280));
    expect(profileUsageOf(cjk).entries).toBe(25);
    expect(withinProfileLimits(profileUsageOf(cjk))).toBe(false);
  });

  it("写满不淘汰：新增被拒，替换后没超仍可替换", () => {
    const fifty = Array.from({ length: 50 }, (_, i) => `fact ${String(i)}`);
    expect(profileWriteFits(fifty, { added: ["new"], removed: [] })).toBe(false);
    expect(profileWriteFits(fifty, { added: ["fact 0 revised"], removed: ["fact 0"] })).toBe(true);
  });

  it("已用 %：取两个上限里较高的、向上取整、封顶 100", () => {
    expect(profileUsedPercent({ entries: 0, tokens: 0 })).toBe(0);
    expect(profileUsedPercent({ entries: 1, tokens: 1 })).toBe(2);
    expect(profileUsedPercent({ entries: 5, tokens: 1750 })).toBe(50);
    expect(profileUsedPercent({ entries: 50, tokens: 10 })).toBe(100);
    expect(profileUsedPercent({ entries: 60, tokens: 9000 })).toBe(100);
  });
});
