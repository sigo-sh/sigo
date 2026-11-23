// 统一搜索（SIGLA-2080 / ADR-0251）的列表编排：一条虚拟化列表里按段排好的件。
// 纯函数、不读数据——成员（自选 / 最近 / 涨跌榜 / 市场结果 / 交易员结果 / 头像条 / 推荐）由 `useMarketSearch` 算好传进来，
// 这里只定「谁在前、谁不出」：
//   - 空词：自选 → 最近（Clear）→ Traders 头像条（收藏交易员 ★ 在前、关注、最近看过）→ 涨跌榜 → Browse all markets → Top traders · 30D；空的段整段不出；
//   - 普通文本：Perps / Spot / Outcome 分组（空组不出）→ Traders（最多 3 条 + See all）→ Ask Bot；
//   - `@`：只有 Traders，下面一行提示 `@` 只搜人；没有市场分组；
//   - 完整地址：一张直达卡 + 说明 + Ask Bot；地址片段仍按普通文本；
//   - 一个市场 / 交易员都没匹配到时 Ask Bot 升到顶部；行情 / 搜索未回时画骨架，不提前判「没找到」。
import type { GroupDiscoveryEntry } from "@sigla/social";
import type { GroupSection, SearchIntent, TraderSection } from "@sigla/unified-search";
import type { TraderRecommendationRow, TraderSearchRow, TraderStripEntry } from "@sigla/users";

/** 稿：Top traders · 30D 三行（接口给前 10，列表只露 3）。 */
const TOP_TRADERS_LIMIT = 3;

/** 段名：渲染时按它取文案。`perps` / `spot` / `outcome` / `traders` / `groups` / `address` 是结果分组。 */
export type MarketSearchSection =
  | "favorites"
  | "recent"
  | "tradersStrip"
  | "topMovers"
  | "perps"
  | "spot"
  | "outcome"
  | "traders"
  | "groups"
  | "topTraders"
  | "address";

export type MarketSearchItem<Row> =
  | {
      readonly type: "header";
      readonly key: string;
      readonly section: MarketSearchSection;
      /** 段头右侧的动作：展开交易员 / 去看全部群 / 清最近看过 / 去 Leaderboard。 */
      readonly action?: "seeAll" | "seeAllGroups" | "clearRecentTraders" | "leaderboard";
    }
  | {
      readonly type: "market";
      readonly key: string;
      readonly section: MarketSearchSection;
      readonly row: Row;
    }
  | { readonly type: "trader"; readonly key: string; readonly row: TraderSearchRow }
  | { readonly type: "group"; readonly key: string; readonly row: GroupDiscoveryEntry }
  | {
      readonly type: "traderStrip";
      readonly key: string;
      readonly rows: readonly TraderStripEntry[];
    }
  | { readonly type: "topTrader"; readonly key: string; readonly row: TraderRecommendationRow }
  | { readonly type: "addressCard"; readonly key: string; readonly row: TraderSearchRow }
  | {
      readonly type: "traderHint";
      readonly key: string;
      readonly hint: "users" | "address";
    }
  | { readonly type: "recents"; readonly key: string; readonly rows: ReadonlyArray<Row> }
  | { readonly type: "moverTabs"; readonly key: string }
  | { readonly type: "browseAll"; readonly key: string }
  | {
      readonly type: "askBot";
      readonly key: string;
      readonly text: string;
      /** `text` = 用户原话；`traders` / `address` = 找人 / 地址直达的预设提示。 */
      readonly mode: "text" | "traders" | "address";
      /** 没匹配到任何市场或交易员：升到顶部、强调底。 */
      readonly prominent: boolean;
    }
  | { readonly type: "noMatch"; readonly key: string; readonly text: string }
  | {
      readonly type: "loading";
      readonly key: string;
      readonly label: "markets" | "traders" | "results";
    };

export interface MarketSearchResults<Row> {
  readonly perp: ReadonlyArray<Row>;
  readonly spot: ReadonlyArray<Row>;
  readonly outcome: ReadonlyArray<Row>;
}

export interface MarketSearchItemsInput<Row> {
  /** 已解析的意图；`showTraders=false` 时只有 empty / text 两种。 */
  readonly intent: SearchIntent;
  readonly favorites: ReadonlyArray<Row>;
  readonly recents: ReadonlyArray<Row>;
  readonly movers: ReadonlyArray<Row>;
  /** `null` = 不在搜索态（空词）。 */
  readonly results: MarketSearchResults<Row> | null;
  /** 行情还在加载（一行都没到）。 */
  readonly isLoading: boolean;
  /** 已按意图投影好的交易员分组（文本最多 3 条 / `@` 全部 / 地址一张）。 */
  readonly traders: TraderSection<TraderSearchRow>;
  readonly tradersLoading: boolean;
  /** Groups 分组（ADR-0284 §4）：文本最多 3 条 + See all；`@` / 地址 / 空态为空。 */
  readonly groups?: GroupSection<GroupDiscoveryEntry>;
  readonly groupsLoading?: boolean;
  /** 空态 Traders 头像条：收藏交易员在前、关注、最近看过（已去重）。 */
  readonly traderStrip: readonly TraderStripEntry[];
  /** 本机有「最近看过」才出 Clear recent（它只清最近看过，不动关注）。 */
  readonly hasRecentTraders: boolean;
  /** 空态 Top traders · 30D 的推荐行（server 已过滤 / 排序，最多 10）。 */
  readonly recommendations: readonly TraderRecommendationRow[];
}

function section<Row extends { readonly key: string }>(
  name: MarketSearchSection,
  rows: ReadonlyArray<Row>,
): MarketSearchItem<Row>[] {
  return [
    { type: "header", key: `header:${name}`, section: name },
    // 同一市场可同时在自选与涨跌榜：列表键带段名，免得 FlashList 键撞
    ...rows.map((row) => ({
      type: "market" as const,
      key: `${name}:${row.key}`,
      section: name,
      row,
    })),
  ];
}

const EMPTY_GROUP_SECTION: GroupSection<GroupDiscoveryEntry> = {
  rows: [],
  total: 0,
  showSeeAll: false,
  seeAllQuery: null,
};

function groupSection<Row>(
  groups: GroupSection<GroupDiscoveryEntry> = EMPTY_GROUP_SECTION,
): MarketSearchItem<Row>[] {
  if (groups.rows.length === 0) return [];
  return [
    {
      type: "header",
      key: "header:groups",
      section: "groups",
      ...(groups.showSeeAll ? { action: "seeAllGroups" as const } : {}),
    },
    ...groups.rows.map((row): MarketSearchItem<Row> => ({
      type: "group",
      key: `groups:${row.groupId}`,
      row,
    })),
  ];
}

function traderSection<Row>(
  traders: TraderSection<TraderSearchRow>,
  showSeeAll: boolean,
): MarketSearchItem<Row>[] {
  return [
    {
      type: "header",
      key: "header:traders",
      section: "traders",
      ...(showSeeAll ? { action: "seeAll" as const } : {}),
    },
    ...traders.rows.map((row, index): MarketSearchItem<Row> => ({
      type: "trader",
      key: `traders:${row.address ?? row.user?.userId ?? index}`,
      row,
    })),
  ];
}

export function buildMarketSearchItems<Row extends { readonly key: string }>({
  intent,
  favorites,
  recents,
  movers,
  results,
  isLoading,
  traders,
  tradersLoading,
  groups = EMPTY_GROUP_SECTION,
  groupsLoading = false,
  traderStrip,
  hasRecentTraders,
  recommendations,
}: MarketSearchItemsInput<Row>): ReadonlyArray<MarketSearchItem<Row>> {
  if (intent.kind === "empty") {
    return [
      ...(favorites.length === 0 ? [] : section("favorites", favorites)),
      ...(recents.length === 0
        ? []
        : [
            { type: "header" as const, key: "header:recent", section: "recent" as const },
            { type: "recents" as const, key: "recents", rows: recents },
          ]),
      ...(traderStrip.length === 0
        ? []
        : [
            {
              type: "header" as const,
              key: "header:tradersStrip",
              section: "tradersStrip" as const,
              ...(hasRecentTraders ? { action: "clearRecentTraders" as const } : {}),
            },
            { type: "traderStrip" as const, key: "traderStrip", rows: traderStrip },
          ]),
      { type: "header", key: "header:topMovers", section: "topMovers" },
      { type: "moverTabs", key: "moverTabs" },
      ...(isLoading && movers.length === 0
        ? [{ type: "loading" as const, key: "loading:topMovers", label: "markets" as const }]
        : []),
      ...movers.map((row) => ({
        type: "market" as const,
        key: `topMovers:${row.key}`,
        section: "topMovers" as const,
        row,
      })),
      { type: "browseAll", key: "browseAll" },
      ...(recommendations.length === 0
        ? []
        : [
            {
              type: "header" as const,
              key: "header:topTraders",
              section: "topTraders" as const,
              action: "leaderboard" as const,
            },
            ...recommendations.slice(0, TOP_TRADERS_LIMIT).map((row): MarketSearchItem<Row> => ({
              type: "topTrader",
              key: `topTraders:${row.address}`,
              row,
            })),
          ]),
    ];
  }

  if (intent.kind === "address") {
    return [
      { type: "header", key: "header:address", section: "address" },
      ...(traders.rows.length === 0
        ? tradersLoading
          ? [{ type: "loading" as const, key: "loading:address", label: "traders" as const }]
          : []
        : [
            {
              type: "addressCard" as const,
              key: "address:card",
              row: traders.rows[0],
            },
          ]),
      { type: "traderHint", key: "traderHint:address", hint: "address" },
      { type: "askBot", key: "askBot", text: intent.address, mode: "address", prominent: false },
    ];
  }

  if (intent.kind === "users") {
    const header = traderSection<Row>(traders, false);
    return [
      ...(traders.rows.length > 0 ? header : []),
      ...(traders.rows.length === 0 && tradersLoading
        ? [{ type: "loading" as const, key: "loading:traders", label: "traders" as const }]
        : []),
      { type: "traderHint", key: "traderHint:users", hint: "users" },
      ...(intent.query.trim() === ""
        ? []
        : [
            {
              type: "askBot" as const,
              key: "askBot",
              text: intent.query,
              mode: "traders" as const,
              prominent: false,
            },
          ]),
    ];
  }

  if (results === null) return [];

  const marketSections = [
    ...(results.perp.length === 0 ? [] : section<Row>("perps", results.perp)),
    ...(results.spot.length === 0 ? [] : section<Row>("spot", results.spot)),
    ...(results.outcome.length === 0 ? [] : section<Row>("outcome", results.outcome)),
  ];
  const tradersPresent = traders.rows.length > 0;
  const groupsPresent = groups.rows.length > 0;
  if (marketSections.length === 0 && !tradersPresent && !groupsPresent) {
    if (isLoading || tradersLoading || groupsLoading)
      return [
        { type: "loading", key: "loading:results", label: "results" },
        { type: "askBot", key: "askBot", text: intent.query, mode: "text", prominent: false },
      ];
    return [
      { type: "askBot", key: "askBot", text: intent.query, mode: "text", prominent: true },
      { type: "noMatch", key: "noMatch", text: intent.query },
    ];
  }
  return [
    ...marketSections,
    ...(tradersPresent ? traderSection<Row>(traders, traders.showSeeAll) : []),
    ...groupSection<Row>(groups),
    { type: "askBot", key: "askBot", text: intent.query, mode: "text", prominent: false },
  ];
}
