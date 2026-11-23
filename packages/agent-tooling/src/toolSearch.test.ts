import { describe, expect, it } from "vitest";

import {
  groupWildcardId,
  searchTools,
  TOOL_SEARCH_DESCRIPTION_MAX_CHARS,
  TOOL_SEARCH_LIST_MAX_CHARS,
  TOOL_SEARCH_MAX_HITS,
  toolSearchDescription,
  ToolSearchInputSchema,
  toolSearchListing,
  type ToolSearchGroup,
} from "./toolSearch";

const corpus = [
  { name: "hl__get_candles", description: "OHLCV candles for a perp or spot market." },
  { name: "hl__get_trade_history", description: "Past fills, funding payments and TWAP slices." },
  { name: "hl__get_portfolio_performance", description: "Account value and PnL over a range." },
];

describe("searchTools（BM25）", () => {
  it("按相关度排序：只命中有词重叠的", () => {
    expect(searchTools(corpus, "candles chart").map((hit) => hit.name)).toEqual([
      "hl__get_candles",
    ]);
    expect(searchTools(corpus, "funding fills").map((hit) => hit.name)).toEqual([
      "hl__get_trade_history",
    ]);
  });

  it("名字里的词也参与匹配（`__` / `_` 切词，大小写无关）", () => {
    expect(searchTools(corpus, "Portfolio")[0]?.name).toBe("hl__get_portfolio_performance");
  });

  it("稀有词权重高于常见词：两词都命中时稀有词那条在前", () => {
    // "get" 三条都有、"pnl" 只一条
    const names = searchTools(corpus, "get pnl").map((hit) => hit.name);
    expect(names[0]).toBe("hl__get_portfolio_performance");
    expect(names).toHaveLength(3);
  });

  it("查询恰为限定名：该条排第一", () => {
    expect(searchTools(corpus, "hl__get_trade_history candles")[0]?.name).toBe(
      "hl__get_trade_history",
    );
  });

  it("无重叠 / 空查询 → 空；至多 8 条", () => {
    expect(searchTools(corpus, "weather")).toEqual([]);
    expect(searchTools(corpus, "  ")).toEqual([]);
    const many = Array.from({ length: 20 }, (_, i) => ({
      name: `hl__tool_${String(i)}`,
      description: "market data",
    }));
    expect(searchTools(many, "market")).toHaveLength(TOOL_SEARCH_MAX_HITS);
    expect(TOOL_SEARCH_MAX_HITS).toBe(8);
  });
});

describe("toolSearchListing（ADR-0294 §4 分组名单）", () => {
  const hl: ToolSearchGroup = {
    id: "hl",
    title: "Hyperliquid",
    fold: "never",
    names: ["hl__get_candles", "hl__get_trade_history"],
  };
  const core: ToolSearchGroup = { id: "core", fold: "never", names: ["get_strategy_guide"] };
  const named = (id: string, count: number, width = 40) =>
    Array.from({ length: count }, (_, i) => `${id}__${"t".repeat(width)}_${String(i)}`);

  it("每组一行：组头（显示名 / 所有者备注）+ 全名，按给定顺序；空组不出现", () => {
    expect(
      toolSearchListing([
        hl,
        core,
        { id: "desktop", fold: "connector", names: [] },
        {
          id: "mcp_research",
          ownerNote: "my research notes server",
          fold: "owner",
          names: ["mcp_research__search"],
        },
      ]),
    ).toBe(
      [
        "hl (Hyperliquid): hl__get_candles, hl__get_trade_history",
        "core: get_strategy_guide",
        'mcp_research (owner note: "my research notes server"): mcp_research__search',
      ].join("\n"),
    );
  });

  it("多连接的 connector 组头列授予了的连接别名；只有一个连接不列（ADR-0294 §4）", () => {
    expect(
      toolSearchListing([
        { ...hl, connections: ["hl"] },
        {
          id: "gcal",
          title: "Google Calendar",
          connections: ["work", "personal"],
          fold: "connector",
          names: ["gcal__list_events"],
        },
        {
          id: "mcp_notes",
          ownerNote: "notes",
          connections: ["a", "b"],
          fold: "owner",
          names: ["mcp_notes__search"],
        },
      ]),
    ).toBe(
      [
        "hl (Hyperliquid): hl__get_candles, hl__get_trade_history",
        "gcal (Google Calendar; connections: work, personal): gcal__list_events",
        'mcp_notes (owner note: "notes"; connections: a, b): mcp_notes__search',
      ].join("\n"),
    );
  });

  it("超 6000 字符：先折自加 MCP（按 tool 数从多到少），再折官方组；不折 never 组", () => {
    const groups: ToolSearchGroup[] = [
      hl,
      { id: "gmail", title: "Gmail", fold: "connector", names: named("gmail", 40) },
      { id: "mcp_a", fold: "owner", names: named("mcp_a", 30) },
      { id: "mcp_b", fold: "owner", names: named("mcp_b", 60) },
    ];
    const listing = toolSearchListing(groups);
    expect(listing.length).toBeLessThanOrEqual(TOOL_SEARCH_LIST_MAX_CHARS);
    expect(listing).toContain('mcp_b: 60 tools, load with names: ["mcp_b__*"]');
    expect(listing).toContain("hl (Hyperliquid): hl__get_candles");
    // mcp_b 折了以后还超（≈ 1800 + 2000 字符没超就停）：gmail 不折
    expect(listing).toContain("gmail (Gmail): gmail__");
  });

  it("自加 MCP 全折了仍超：再折官方组", () => {
    const listing = toolSearchListing([
      hl,
      { id: "gmail", title: "Gmail", fold: "connector", names: named("gmail", 150) },
      { id: "mcp_a", fold: "owner", names: named("mcp_a", 10) },
    ]);
    expect(listing).toContain('mcp_a: 10 tools, load with names: ["mcp_a__*"]');
    expect(listing).toContain('gmail (Gmail): 150 tools, load with names: ["gmail__*"]');
  });

  it("description = 固定说明 + 名单；最坏长度常量覆盖它", () => {
    const description = toolSearchDescription([hl]);
    expect(description.endsWith(toolSearchListing([hl]))).toBe(true);
    expect(TOOL_SEARCH_DESCRIPTION_MAX_CHARS).toBe(
      description.length - toolSearchListing([hl]).length + TOOL_SEARCH_LIST_MAX_CHARS,
    );
  });
});

describe("ToolSearchInputSchema：query | names 二选一（ADR-0294 §5）", () => {
  const parse = (input: unknown) => ToolSearchInputSchema.safeParse(input).success;

  it("只给一个才合法", () => {
    expect(parse({ query: "candles" })).toBe(true);
    expect(parse({ names: ["hl__get_candles", "gmail__*"] })).toBe(true);
    expect(parse({})).toBe(false);
    expect(parse({ query: "x", names: ["hl__get_candles"] })).toBe(false);
  });

  it("names：全名或 `<id>__*`，至多 20 个", () => {
    expect(parse({ names: ["hl__*x"] })).toBe(false);
    expect(parse({ names: ["*"] })).toBe(false);
    expect(parse({ names: Array.from({ length: 21 }, (_, i) => `t${String(i)}`) })).toBe(false);
  });

  it("groupWildcardId", () => {
    expect(groupWildcardId("mcp_research__*")).toBe("mcp_research");
    expect(groupWildcardId("hl__get_candles")).toBeNull();
  });
});
