import { describe, expect, it } from "vitest";

import { parseSearchIntent, type SearchIntent } from "./searchIntent";
import { projectTraderSection, TRADER_GROUP_LIMIT } from "./traderSection";

const rows = [1, 2, 3, 4, 5] as const;

describe("projectTraderSection", () => {
  const text: SearchIntent = { kind: "text", query: "hy" };
  const users: SearchIntent = { kind: "users", query: "hy" };
  const address: SearchIntent = {
    kind: "address",
    address: "0x5117c0a3b4e9d2f1a7c6b5e4d3c2b1a09f8eec09",
  };

  it("普通文本最多 3 条 + See all", () => {
    expect(projectTraderSection({ intent: text, rows, expanded: false })).toEqual({
      rows: [1, 2, 3],
      total: 5,
      showSeeAll: true,
    });
  });

  it("文本不超过 3 条时不显示 See all", () => {
    expect(
      projectTraderSection({
        intent: text,
        rows: rows.slice(0, TRADER_GROUP_LIMIT),
        expanded: false,
      }),
    ).toEqual({
      rows: [1, 2, 3],
      total: 3,
      showSeeAll: false,
    });
  });

  it("展开后出全部，See all 收起", () => {
    expect(projectTraderSection({ intent: text, rows, expanded: true })).toEqual({
      rows: [1, 2, 3, 4, 5],
      total: 5,
      showSeeAll: false,
    });
  });

  it("`@` 只搜人：全部显示、没有 See all", () => {
    expect(projectTraderSection({ intent: users, rows, expanded: false })).toEqual({
      rows: [1, 2, 3, 4, 5],
      total: 5,
      showSeeAll: false,
    });
  });

  it("完整地址只有一张直达卡", () => {
    expect(projectTraderSection({ intent: address, rows, expanded: false })).toEqual({
      rows: [1],
      total: 1,
      showSeeAll: false,
    });
  });

  it("空态不出交易员", () => {
    expect(projectTraderSection({ intent: parseSearchIntent(""), rows, expanded: false })).toEqual({
      rows: [],
      total: 0,
      showSeeAll: false,
    });
  });
});
