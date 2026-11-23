import { describe, expect, it } from "vitest";

import { GROUP_GROUP_LIMIT, projectGroupSection } from "./groupSection";
import { parseSearchIntent, type SearchIntent } from "./searchIntent";

const rows = ["a", "b", "c", "d", "e"] as const;

describe("projectGroupSection", () => {
  const text: SearchIntent = { kind: "text", query: "bt" };
  const users: SearchIntent = { kind: "users", query: "bt" };
  const address: SearchIntent = {
    kind: "address",
    address: "0x5117c0a3b4e9d2f1a7c6b5e4d3c2b1a09f8eec09",
  };

  it("普通文本最多 3 条 + See all，See all 带查询词", () => {
    expect(projectGroupSection(text, rows)).toEqual({
      rows: ["a", "b", "c"],
      total: 5,
      showSeeAll: true,
      seeAllQuery: "bt",
    });
  });

  it("不超过 3 条时没有 See all", () => {
    expect(projectGroupSection(text, rows.slice(0, GROUP_GROUP_LIMIT))).toEqual({
      rows: ["a", "b", "c"],
      total: 3,
      showSeeAll: false,
      seeAllQuery: null,
    });
  });

  it("`@` 开头不出 Groups", () => {
    expect(projectGroupSection(users, rows)).toEqual({
      rows: [],
      total: 0,
      showSeeAll: false,
      seeAllQuery: null,
    });
  });

  it("完整地址不出 Groups", () => {
    expect(projectGroupSection(address, rows).rows).toEqual([]);
  });

  it("空输入不出 Groups", () => {
    expect(projectGroupSection({ kind: "empty" }, rows).rows).toEqual([]);
  });

  it("意图解析后：`@x` 与地址都不命中 text", () => {
    expect(parseSearchIntent("@bt").kind).toBe("users");
    expect(parseSearchIntent("0x5117c0a3b4e9d2f1a7c6b5e4d3c2b1a09f8eec09").kind).toBe("address");
    expect(parseSearchIntent("bt").kind).toBe("text");
  });
});
