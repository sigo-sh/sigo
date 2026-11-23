import { describe, expect, it } from "vitest";

import { parseSearchIntent } from "@sigla/unified-search";
import type { TraderRecommendationRow, TraderSearchRow, TraderStripEntry } from "@sigla/users";

import { buildMarketSearchItems, type MarketSearchItem } from "./marketSearchItems";

interface FakeRow {
  readonly key: string;
  readonly kind: "perp" | "spot" | "outcome";
}

const perp = (key: string): FakeRow => ({ key, kind: "perp" });
const spot = (key: string): FakeRow => ({ key, kind: "spot" });
const outcome = (key: string): FakeRow => ({ key, kind: "outcome" });

const address = "0x5117c0a3b4e9d2f1a7c6b5e4d3c2b1a09f8eec09";

function traderRow(
  overrides: Partial<TraderSearchRow> & { address?: string | null },
): TraderSearchRow {
  return {
    address: overrides.address ?? address,
    user: null,
    leaderboardName: "hyena",
    accountValue: "999980000",
    monthPnl: "4200000",
    ...overrides,
  };
}

/** 把列表压成一眼能读的形状：段头 / 市场行 / 交易员件。 */
function outline(items: ReadonlyArray<MarketSearchItem<FakeRow>>): string[] {
  return items.map((item) => {
    switch (item.type) {
      case "header":
        return `# ${item.section}${actionLabel(item.action)}`;
      case "market":
        return `${item.section}:${item.row.key}`;
      case "trader":
        return `trader:${item.row.address ?? item.row.user?.userId}`;
      case "group":
        return `group:${item.row.groupId}`;
      case "traderStrip":
        return `traderStrip[${item.rows.map((row) => row.key).join(",")}]`;
      case "topTrader":
        return `topTrader:${item.row.address}`;
      case "addressCard":
        return `addressCard:${item.row.address ?? item.row.user?.userId}`;
      case "traderHint":
        return `hint:${item.hint}`;
      case "recents":
        return `recents[${item.rows.map((row) => row.key).join(",")}]`;
      case "askBot":
        return `askBot(${item.text}, ${item.mode}${item.prominent ? ", top" : ""})`;
      case "noMatch":
        return `noMatch(${item.text})`;
      case "loading":
        return `loading:${item.label}`;
      default:
        return item.type;
    }
  });
}

function actionLabel(
  action: "seeAll" | "seeAllGroups" | "clearRecentTraders" | "leaderboard" | undefined,
): string {
  switch (action) {
    case "seeAll":
      return " · See all";
    case "clearRecentTraders":
      return " · Clear recent";
    case "seeAllGroups":
      return " · See all";
    case "leaderboard":
      return " · Leaderboard";
    case undefined:
      return "";
  }
}

const EMPTY_STATE = {
  favorites: [perp("BTC"), perp("HYPE")],
  recents: [perp("ETH"), spot("PURR/USDC")],
  movers: [perp("HYPE"), perp("BTC")],
};
const NO_TRADERS = { rows: [], total: 0, showSeeAll: false };
const NO_EXTRAS = { traderStrip: [], hasRecentTraders: false, recommendations: [] };

function stripEntry(key: string): TraderStripEntry {
  return {
    key,
    userId: key.startsWith("user:") ? key.slice("user:".length) : null,
    address: key.startsWith("address:") ? key.slice("address:".length) : null,
    label: key,
    avatar: { kind: "preset", id: "default" },
    username: key.startsWith("user:") ? key.slice("user:".length) : null,
    watched: key.startsWith("address:"),
    source: key.startsWith("user:") ? "following" : "watched",
  };
}

function recommendationRow(
  overrides: Partial<TraderRecommendationRow> = {},
): TraderRecommendationRow {
  return {
    address: "0x" + "ab".repeat(20),
    user: null,
    leaderboardName: "whale",
    monthPnl: "4200",
    monthRoi: "0.124",
    ...overrides,
  };
}

describe("buildMarketSearchItems", () => {
  it("空词 = 自选 → 最近 → 涨跌榜 → Browse all", () => {
    expect(
      outline(
        buildMarketSearchItems({
          ...NO_EXTRAS,
          ...EMPTY_STATE,
          intent: parseSearchIntent("  "),
          results: null,
          isLoading: false,
          traders: NO_TRADERS,
          tradersLoading: false,
        }),
      ),
    ).toEqual([
      "# favorites",
      "favorites:BTC",
      "favorites:HYPE",
      "# recent",
      "recents[ETH,PURR/USDC]",
      "# topMovers",
      "moverTabs",
      "topMovers:HYPE",
      "topMovers:BTC",
      "browseAll",
    ]);
  });

  it("空态里没有自选 / 没有最近的段整段不出；涨跌榜与 Browse all 恒在", () => {
    expect(
      outline(
        buildMarketSearchItems({
          ...NO_EXTRAS,
          intent: parseSearchIntent(""),
          favorites: [],
          recents: [],
          movers: [],
          results: null,
          isLoading: false,
          traders: NO_TRADERS,
          tradersLoading: false,
        }),
      ),
    ).toEqual(["# topMovers", "moverTabs", "browseAll"]);
  });

  it("同一市场在自选与涨跌榜各出一次，列表键不撞", () => {
    const keys = buildMarketSearchItems({
      ...NO_EXTRAS,
      ...EMPTY_STATE,
      intent: parseSearchIntent(""),
      results: null,
      isLoading: false,
      traders: NO_TRADERS,
      tradersLoading: false,
    }).map((item) => item.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("普通文本 = 市场分组 → Traders（最多 3 + See all）→ Ask Bot", () => {
    const traders = [
      traderRow({}),
      traderRow({ address: "0x" + "ab".repeat(20) }),
      traderRow({ address: "0x" + "cd".repeat(20) }),
    ];
    expect(
      outline(
        buildMarketSearchItems({
          ...NO_EXTRAS,
          ...EMPTY_STATE,
          intent: parseSearchIntent(" hy "),
          isLoading: false,
          results: { perp: [perp("HYPE"), perp("HYPER")], spot: [], outcome: [outcome("o1")] },
          traders: { rows: traders, total: 5, showSeeAll: true },
          tradersLoading: false,
        }),
      ),
    ).toEqual([
      "# perps",
      "perps:HYPE",
      "perps:HYPER",
      "# outcome",
      "outcome:o1",
      "# traders · See all",
      `trader:${traders[0]!.address}`,
      `trader:${traders[1]!.address}`,
      `trader:${traders[2]!.address}`,
      "askBot(hy, text)",
    ]);
  });

  it("`@` 只搜人：没有市场分组，Traders 全部显示且没有 See all", () => {
    const traders = [traderRow({}), traderRow({ address: "0x" + "ab".repeat(20) })];
    expect(
      outline(
        buildMarketSearchItems({
          ...NO_EXTRAS,
          ...EMPTY_STATE,
          intent: parseSearchIntent("@hy"),
          isLoading: false,
          results: null,
          traders: { rows: traders, total: 2, showSeeAll: false },
          tradersLoading: false,
        }),
      ),
    ).toEqual([
      "# traders",
      `trader:${traders[0]!.address}`,
      `trader:${traders[1]!.address}`,
      "hint:users",
      "askBot(hy, traders)",
    ]);
  });

  it("`@` 后为空：只留提示，不发 Ask Bot", () => {
    expect(
      outline(
        buildMarketSearchItems({
          ...NO_EXTRAS,
          ...EMPTY_STATE,
          intent: parseSearchIntent("@"),
          isLoading: false,
          results: null,
          traders: NO_TRADERS,
          tradersLoading: false,
        }),
      ),
    ).toEqual(["hint:users"]);
  });

  it("完整地址：只有一张直达卡 + 说明 + Ask Bot", () => {
    expect(
      outline(
        buildMarketSearchItems({
          ...NO_EXTRAS,
          ...EMPTY_STATE,
          intent: parseSearchIntent(address),
          isLoading: false,
          results: null,
          traders: { rows: [traderRow({})], total: 1, showSeeAll: false },
          tradersLoading: false,
        }),
      ),
    ).toEqual([
      "# address",
      `addressCard:${address}`,
      "hint:address",
      `askBot(${address}, address)`,
    ]);
  });

  it("地址还没回：画交易员骨架，不出现市场分组", () => {
    expect(
      outline(
        buildMarketSearchItems({
          ...NO_EXTRAS,
          ...EMPTY_STATE,
          intent: parseSearchIntent(address),
          isLoading: false,
          results: null,
          traders: NO_TRADERS,
          tradersLoading: true,
        }),
      ),
    ).toEqual(["# address", "loading:traders", "hint:address", `askBot(${address}, address)`]);
  });

  it("没匹配到任何市场或交易员 ⇒ Ask Bot 升到顶部，下面一句「没找到」", () => {
    expect(
      outline(
        buildMarketSearchItems({
          ...NO_EXTRAS,
          ...EMPTY_STATE,
          intent: parseSearchIntent("long btc 10x"),
          isLoading: false,
          results: { perp: [], spot: [], outcome: [] },
          traders: NO_TRADERS,
          tradersLoading: false,
        }),
      ),
    ).toEqual(["askBot(long btc 10x, text, top)", "noMatch(long btc 10x)"]);
  });

  it("有市场结果但没有交易员：不出现空的 Traders 段头", () => {
    expect(
      outline(
        buildMarketSearchItems({
          ...NO_EXTRAS,
          ...EMPTY_STATE,
          intent: parseSearchIntent("hype"),
          isLoading: false,
          results: { perp: [perp("HYPE")], spot: [], outcome: [] },
          traders: NO_TRADERS,
          tradersLoading: false,
        }),
      ),
    ).toEqual(["# perps", "perps:HYPE", "askBot(hype, text)"]);
  });

  it("市场没命中但交易员命中：不显示「没找到」", () => {
    expect(
      outline(
        buildMarketSearchItems({
          ...NO_EXTRAS,
          ...EMPTY_STATE,
          intent: parseSearchIntent("hyena"),
          isLoading: false,
          results: { perp: [], spot: [], outcome: [] },
          traders: { rows: [traderRow({})], total: 1, showSeeAll: false },
          tradersLoading: false,
        }),
      ),
    ).toEqual(["# traders", `trader:${address}`, "askBot(hyena, text)"]);
  });

  it("行情 / 交易员搜索还没回：画骨架；搜索不提前判「没找到」", () => {
    expect(
      outline(
        buildMarketSearchItems({
          ...NO_EXTRAS,
          intent: parseSearchIntent("eth"),
          favorites: [],
          recents: [],
          movers: [],
          results: { perp: [], spot: [], outcome: [] },
          isLoading: true,
          traders: NO_TRADERS,
          tradersLoading: false,
        }),
      ),
    ).toEqual(["loading:results", "askBot(eth, text)"]);
    expect(
      outline(
        buildMarketSearchItems({
          ...NO_EXTRAS,
          ...EMPTY_STATE,
          intent: parseSearchIntent("eth"),
          results: { perp: [], spot: [], outcome: [] },
          isLoading: false,
          traders: NO_TRADERS,
          tradersLoading: true,
        }),
      ),
    ).toEqual(["loading:results", "askBot(eth, text)"]);
  });

  it("空态头像条：关注在前、最近看过在后；有最近看过才出 Clear recent", () => {
    const traderStrip = [stripEntry("user:u1"), stripEntry(`address:${address}`)];
    expect(
      outline(
        buildMarketSearchItems({
          ...NO_EXTRAS,
          ...EMPTY_STATE,
          intent: parseSearchIntent(""),
          results: null,
          isLoading: false,
          traders: NO_TRADERS,
          tradersLoading: false,
          traderStrip,
          hasRecentTraders: true,
        }),
      ),
    ).toEqual([
      "# favorites",
      "favorites:BTC",
      "favorites:HYPE",
      "# recent",
      "recents[ETH,PURR/USDC]",
      "# tradersStrip · Clear recent",
      "traderStrip[user:u1,address:0x5117c0a3b4e9d2f1a7c6b5e4d3c2b1a09f8eec09]",
      "# topMovers",
      "moverTabs",
      "topMovers:HYPE",
      "topMovers:BTC",
      "browseAll",
    ]);
  });

  it("只有关注、没有最近看过：头像条照出，但不出 Clear recent", () => {
    expect(
      outline(
        buildMarketSearchItems({
          ...NO_EXTRAS,
          ...EMPTY_STATE,
          intent: parseSearchIntent(""),
          results: null,
          isLoading: false,
          traders: NO_TRADERS,
          tradersLoading: false,
          traderStrip: [stripEntry("user:u1")],
          hasRecentTraders: false,
        }),
      ),
    ).toContain("# tradersStrip");
    expect(
      outline(
        buildMarketSearchItems({
          ...NO_EXTRAS,
          ...EMPTY_STATE,
          intent: parseSearchIntent(""),
          results: null,
          isLoading: false,
          traders: NO_TRADERS,
          tradersLoading: false,
          traderStrip: [stripEntry("user:u1")],
          hasRecentTraders: false,
        }),
      ),
    ).not.toContain("# tradersStrip · Clear recent");
  });

  it("Top traders · 30D 在 Browse all 之后，最多 3 行 + Leaderboard 链接", () => {
    const recommendations = [
      recommendationRow({ address: "0x" + "01".repeat(20) }),
      recommendationRow({ address: "0x" + "02".repeat(20) }),
      recommendationRow({ address: "0x" + "03".repeat(20) }),
      recommendationRow({ address: "0x" + "04".repeat(20) }),
    ];
    expect(
      outline(
        buildMarketSearchItems({
          ...NO_EXTRAS,
          ...EMPTY_STATE,
          intent: parseSearchIntent(""),
          results: null,
          isLoading: false,
          traders: NO_TRADERS,
          tradersLoading: false,
          recommendations,
        }),
      ).slice(-5),
    ).toEqual([
      "browseAll",
      "# topTraders · Leaderboard",
      `topTrader:${recommendations[0]!.address}`,
      `topTrader:${recommendations[1]!.address}`,
      `topTrader:${recommendations[2]!.address}`,
    ]);
  });

  it("Groups 段在 Traders 之后、Ask Bot 之前：最多 3 条 + See all", () => {
    const groups = Array.from({ length: 4 }, (_, index) => ({
      groupId: `grp_${index}`,
      name: `Group ${index}`,
      origin: "user" as const,
      official: false,
      memberCount: index,
      messages24h: index,
      lastActiveAt: "2026-11-11T00:00:00.000Z",
      joined: false,
    }));
    expect(
      outline(
        buildMarketSearchItems({
          ...NO_EXTRAS,
          intent: parseSearchIntent("degens"),
          favorites: [],
          recents: [],
          movers: [],
          results: { perp: [perp("BTC")], spot: [], outcome: [] },
          isLoading: false,
          traders: { rows: [traderRow({})], total: 1, showSeeAll: false },
          tradersLoading: false,
          groups: { rows: groups.slice(0, 3), total: 4, showSeeAll: true, seeAllQuery: "degens" },
          groupsLoading: false,
        }),
      ),
    ).toEqual([
      "# perps",
      "perps:BTC",
      "# traders",
      `trader:${address}`,
      "# groups · See all",
      "group:grp_0",
      "group:grp_1",
      "group:grp_2",
      "askBot(degens, text)",
    ]);
  });
});
