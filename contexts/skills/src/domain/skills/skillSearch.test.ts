import { describe, expect, it } from "vitest";

import { searchSkillCatalog, skillSearchTokens } from "./skillSearch";

const CATALOG = [
  {
    name: "morning-brief",
    description: "Write the morning market brief: funding, open interest, BTC and ETH.",
  },
  {
    name: "risk-check",
    description: "Check account risk before opening a position: leverage and margin.",
  },
  { name: "weekly-review", description: "Aggregate this week's trades into a review." },
  { name: "funding-scan", description: "Scan perps for extreme funding rates." },
  { name: "zh-daily", description: "每日复盘：汇总当天成交与盈亏。" },
  { name: "a1", description: "x" },
  { name: "a2", description: "x" },
  { name: "a3", description: "x" },
  { name: "a4", description: "x" },
  { name: "a5", description: "x" },
  { name: "a6", description: "x" },
];

describe("read_skill query 的 BM25（ADR-0307 §4.2）", () => {
  it("词元：拉丁按词小写、name 连字符切开；CJK 单字 + 二字", () => {
    expect(skillSearchTokens("Risk-Check BTC")).toEqual(["risk", "check", "btc"]);
    expect(skillSearchTokens("复盘")).toEqual(["复", "盘", "复盘"]);
  });

  it("按相关度排序，只回 name + 描述", () => {
    const hits = searchSkillCatalog(CATALOG, "funding rates");
    expect(hits[0]).toEqual(CATALOG[3]);
    expect(hits.map((hit) => hit.name)).toContain("morning-brief");
    expect(Object.keys(hits[0]!)).toEqual(["name", "description"]);
  });

  it("中文按字 / 二字召回", () => {
    expect(searchSkillCatalog(CATALOG, "复盘")[0]?.name).toBe("zh-daily");
  });

  it("至多 5 条；同分按 name 码点序；无命中 → 空", () => {
    expect(searchSkillCatalog(CATALOG, "x").map((hit) => hit.name)).toEqual([
      "a1",
      "a2",
      "a3",
      "a4",
      "a5",
    ]);
    expect(searchSkillCatalog(CATALOG, "nothing-matches-here")).toEqual([]);
    expect(searchSkillCatalog(CATALOG, "   ")).toEqual([]);
    expect(searchSkillCatalog([], "funding")).toEqual([]);
  });
});
