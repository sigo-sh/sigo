// 统一搜索的数据面（SIGLA-2080 / ADR-0251）：同一份全 multiverse 行（`useMarketListRows`，与 Markets / picker 同源）
// + server 交易员搜索 → 自选 / 最近 / 涨跌榜 / 分组结果 / Traders / 地址直达卡 → 编排成一条列表。
// 成员与顺序全部来自 `@sigla/market-selector`（Strict、搜索相关度、涨跌榜、最近）与 `@sigla/unified-search`
// （意图解析、交易员分组）；这里只做组合。行情随推送更新；失焦冻结（屏级 `ScreenDemandBoundary`，ADR-0130）。
import { useState } from "react";

import {
  groupMarketsByKind,
  isSearchQuery,
  searchMarkets,
  selectMarkets,
  selectTopMovers,
  useMarketSelectorPreferences,
  useRecentMarketKeys,
  type MarketTopMoverMode,
} from "@sigla/market-selector";
import { useGroupSearch } from "@sigla/social";
import {
  marketOnlyIntent,
  parseSearchIntent,
  projectGroupSection,
  projectTraderSection,
  traderSearchQueryOf,
} from "@sigla/unified-search";
import {
  usePublicUserFollows,
  useTraderRecommendations,
  useTraderSearch,
  useUserSession,
  useWatchedTraders,
} from "@sigla/users";
import { composeTraderStrip } from "@sigla/users/shell";

import type { MarketListRow } from "../market-picker/marketListProjection";
import { resolveMobilePreferences, useMarketListRows } from "../market-picker/useMarketList";
import { useScreenDemand } from "../navigation/screenDemandContext";
import { publicUserSource } from "../users/publicUserSource";
import { useRecentTraders } from "../users/recentTradersStore";
import { buildMarketSearchItems, type MarketSearchItem } from "./marketSearchItems";

/** 稿：涨跌榜一档 5 行，下面就是 Browse all markets。 */
const TOP_MOVERS_LIMIT = 5;

export interface MarketSearchModel {
  readonly items: ReadonlyArray<MarketSearchItem<MarketListRow>>;
  /** See all：只对普通文本生效，展开 server 返回的全部交易员。 */
  readonly expandTraders: () => void;
}

export function useMarketSearch(
  query: string,
  moverMode: MarketTopMoverMode,
  { showTraders = true }: { readonly showTraders?: boolean } = {},
): MarketSearchModel {
  const demand = useScreenDemand();
  const { rows, isLoading } = useMarketListRows(demand);
  const preferences = resolveMobilePreferences(useMarketSelectorPreferences());
  const recentKeys = useRecentMarketKeys();
  const { strict } = preferences;
  const source = publicUserSource();
  const session = useUserSession();
  const ownUserId = session.sessionPresent ? session.userId : null;

  // showTraders=false 时不解释 `@` / 地址：输入全按市场文本搜（测试 / 窄入口用）。
  const intent = showTraders ? parseSearchIntent(query) : marketOnlyIntent(query);
  const traderQuery = showTraders ? traderSearchQueryOf(intent) : null;
  const traderSearch = useTraderSearch(source, traderQuery ?? "", traderQuery !== null);
  const [expandedFor, setExpandedFor] = useState<string | null>(null);
  const expanded = intent.kind === "text" && expandedFor === intent.query;
  const traders = projectTraderSection({
    intent,
    rows: showTraders ? traderSearch.rows : [],
    expanded,
  });
  // Groups 分组（ADR-0284 §4）：只有普通文本；`@` / 地址意图不上请求也不出段。
  const groupSearch = useGroupSearch(
    intent.kind === "text" ? intent.query : "",
    showTraders && intent.kind === "text",
  );
  const groups = projectGroupSection(intent, groupSearch.items);

  // 空态 Traders 头像条：我关注的人在前、最近看过在后；两者都只在本屏有数据需求时读。
  const following = usePublicUserFollows(
    source,
    ownUserId ?? "",
    "following",
    showTraders && demand.data && ownUserId !== null,
  );
  const recentTraders = useRecentTraders();
  const watchedTraders = useWatchedTraders();
  const composedStrip = composeTraderStrip(
    following.data?.items ?? [],
    recentTraders,
    watchedTraders,
  );
  const traderStrip = showTraders ? composedStrip : [];

  // Top traders · 30D：server 复用 Leaderboard 缓存算好，壳只取前 3 渲染。
  const recommendations = useTraderRecommendations(source, showTraders && demand.data);

  const byKey = new Map(rows.map((row) => [row.key, row]));
  // 自选段沿用 Favorites tab 的成员与排序（同一份偏好）
  const favorites = selectMarkets(rows, {
    preferences: { ...preferences, mainTab: "favorites" },
    searchQuery: "",
  }).rows;
  // 当前网络 / 当前行快照里没有的旧键直接跳过
  const recents = recentKeys.flatMap((key) => {
    const row = byKey.get(key);
    return row === undefined ? [] : [row];
  });
  const movers = selectTopMovers(rows, { mode: moverMode, strict, limit: TOP_MOVERS_LIMIT });
  const results =
    intent.kind === "text" && isSearchQuery(intent.query)
      ? groupMarketsByKind(searchMarkets(rows, intent.query, strict))
      : null;

  return {
    items: buildMarketSearchItems({
      intent,
      favorites,
      recents,
      movers,
      results,
      isLoading,
      traders,
      tradersLoading: showTraders && traderSearch.isFetching,
      groups,
      groupsLoading: showTraders && intent.kind === "text" && groupSearch.status === "loading",
      traderStrip,
      hasRecentTraders: recentTraders.length > 0,
      recommendations: showTraders ? recommendations.rows : [],
    }),
    expandTraders: () => {
      if (intent.kind === "text") setExpandedFor(intent.query);
    },
  };
}
