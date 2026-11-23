// @sigla/unified-search —— 统一搜索（市场 + 交易员）的纯函数层（ADR-0251）。
//
// 这里只有意图与分组语义，没有 React、没有网络、没有壳的列表件：
//   · mobile 搜索 tab 用它们决定「市场 / Traders / 地址直达卡 / Ask Bot」谁出现；
//   · web / 桌面 ⌘K（SIGLA-2111）复用同一套判定，避免两壳各写一份隐私与排序之外的展示规则。
export {
  isFullAddress,
  marketOnlyIntent,
  parseSearchIntent,
  traderSearchQueryOf,
  TRADER_SEARCH_MIN_QUERY_LENGTH,
  type SearchIntent,
} from "./searchIntent";
// 币种标签（SIG-251）：符号 → 交易定位串，两壳共用；壳把当前网络的 perps / spot 清单递进来。
export { resolveCashtagTradeTarget, type CashtagMarketIndex } from "./cashtag";
export {
  projectTraderSection,
  TRADER_GROUP_LIMIT,
  type TraderSection,
  type TraderSectionInput,
} from "./traderSection";
// Groups 分组（ADR-0284 §4）：两壳共用「露 3 条 + See all 进群目录」的展示规则。
export {
  GROUP_GROUP_LIMIT,
  GROUP_SEARCH_MIN_QUERY_LENGTH,
  projectGroupSection,
  type GroupSection,
} from "./groupSection";
// 「最近看过」的本机数据形状与合并语义（SIGLA-2105 / SIGLA-2111）：两壳共用，存储各自接。
export {
  mergeRecentTrader,
  parseRecentTraders,
  RECENT_TRADERS_LIMIT,
  type RecentTrader,
  type RecentTraderAvatar,
} from "./recentTraders";
export { createRecentTradersStore } from "./recentTradersStore";
export type { RecentTradersStorage, RecentTradersStore } from "./recentTradersStore";
