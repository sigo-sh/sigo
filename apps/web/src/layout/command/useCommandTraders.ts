// ⌘K 面板的交易员数据面（SIGLA-2111 / ADR-0251）：意图解析、server 搜索、空态推荐与本机发现条目
// 都从 headless 拿；这里只按面板的显示规模截断，并把行投影成 `CommandTrader`。
import { useState } from "react";

import {
  parseSearchIntent,
  projectTraderSection,
  traderSearchQueryOf,
  type SearchIntent,
} from "@sigla/unified-search";
import {
  useOwnFollowing,
  useTraderRecommendations,
  useTraderSearch,
  useUserSession,
  useWatchedTraders,
} from "@sigla/users";
import { composeTraderStrip } from "@sigla/users/shell";

import { publicUserSource } from "@/platform/users/publicUserSource";
import { useRecentTraders } from "@/platform/users/recentTradersStore";

import {
  commandTraderRowsForIntent,
  discoveryTraderOf,
  recommendedTraderOf,
  searchTraderOf,
  type CommandTrader,
} from "./commandTraders";

/** 空态 Traders 组最多露几条；再往后是 Top traders，别把面板首屏挤满。 */
const DISCOVERY_TRADER_LIMIT = 6;
/** 稿：Top traders · 30D 三行。 */
const TOP_TRADER_LIMIT = 3;

export interface CommandTradersModel {
  readonly intent: SearchIntent;
  /** 该档意图下要渲染的搜索行（文本 ≤3 条 + See all / `@` 全部 / 地址一张）。 */
  readonly searchRows: readonly CommandTrader[];
  readonly searchTotal: number;
  readonly showSeeAll: boolean;
  readonly searchPending: boolean;
  /** 空态：关注 + 收藏 + 最近看过（已去重）。 */
  readonly discoveryRows: readonly CommandTrader[];
  /** 空态：Top traders · 30D 前 3。 */
  readonly topRows: readonly CommandTrader[];
  readonly expandTraders: () => void;
}

export function useCommandTraders(query: string): CommandTradersModel {
  const source = publicUserSource();
  const session = useUserSession();
  const ownUserId = session.sessionPresent ? session.userId : null;
  const intent = parseSearchIntent(query);
  const traderQuery = traderSearchQueryOf(intent);
  const search = useTraderSearch(source, traderQuery ?? "", traderQuery !== null);
  const [expandedFor, setExpandedFor] = useState<string | null>(null);
  const expanded = intent.kind === "text" && expandedFor === intent.query;
  // 地址直达只认这一条地址：`keepPreviousData` 会把上一个查询的行留一帧，别拿它冒充直达卡。
  const searchRows = commandTraderRowsForIntent(intent, search.rows.map(searchTraderOf));
  const section = projectTraderSection({
    intent,
    rows: searchRows,
    expanded,
  });

  const discoveryIntent = intent.kind === "empty";
  const following = useOwnFollowing(source, discoveryIntent && ownUserId !== null);
  const recents = useRecentTraders();
  const watched = useWatchedTraders();
  const strip = composeTraderStrip(following.data?.items ?? [], recents, watched);
  const discoveryRows = discoveryIntent
    ? strip.slice(0, DISCOVERY_TRADER_LIMIT).map(discoveryTraderOf)
    : [];

  const recommendations = useTraderRecommendations(source, discoveryIntent);
  const topRows = discoveryIntent
    ? recommendations.rows.slice(0, TOP_TRADER_LIMIT).map(recommendedTraderOf)
    : [];

  return {
    intent,
    searchRows: section.rows,
    searchTotal: section.total,
    showSeeAll: section.showSeeAll,
    searchPending: search.isFetching,
    discoveryRows,
    topRows,
    expandTraders: () => {
      if (intent.kind === "text") setExpandedFor(intent.query);
    },
  };
}
