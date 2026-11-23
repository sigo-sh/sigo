// ⌘K 面板里交易员行的视图壳（SIGLA-2111 / ADR-0251）：
// 身份 / 隐私投影在 `@sigla/users` 的 `traderRowOfSearch` / `traderRowOfRecommendation`，
// 这里只加列表键与「从哪来」/ 收藏态，行组件只按字段渲染。
import { isValidAddress, type Address } from "@sigla/shared-kernel";
import type { SearchIntent } from "@sigla/unified-search";
import type {
  TraderRecommendationRow,
  TraderRow,
  TraderSearchRow,
  TraderStripEntry,
} from "@sigla/users";
import { traderRowOfRecommendation, traderRowOfSearch } from "@sigla/users/shell";

/** 这一行从哪来：搜索 / 推荐 / 空态头像条的三类。 */
export type CommandTraderSource = "search" | "recommendation" | "watched" | "following" | "recent";

export interface CommandTrader extends TraderRow {
  /** cmdk 列表键：`user:<id>` / `address:<0x…>`。 */
  readonly key: string;
  readonly watched: boolean;
  readonly source: CommandTraderSource;
}

/** 打开目标：有 Sigla 身份按 userId，匿名地址按 address；两者都没有返回 null。 */
export type CommandTraderTarget =
  { readonly userId: string } | { readonly address: Address } | null;

function baseOf(address: string | null, userId: string | null): Pick<CommandTrader, "key"> {
  if (userId !== null) return { key: `user:${userId}` };
  return { key: `address:${address ?? ""}` };
}

/** server 交易员搜索的一行。 */
export function searchTraderOf(row: TraderSearchRow): CommandTrader {
  const view = traderRowOfSearch(row);
  return {
    ...view,
    ...baseOf(view.address, view.userId),
    watched: false,
    source: "search",
  };
}

/** 搜索空态 Top traders · 30D 的一行。 */
export function recommendedTraderOf(row: TraderRecommendationRow): CommandTrader {
  const view = traderRowOfRecommendation(row);
  return {
    ...view,
    ...baseOf(view.address, view.userId),
    watched: false,
    source: "recommendation",
  };
}

/** 空态 Traders 头像条（关注 / 收藏 / 最近看过）的一行。 */
export function discoveryTraderOf(entry: TraderStripEntry): CommandTrader {
  return {
    key: entry.key,
    userId: entry.userId,
    address: entry.address,
    label: entry.label,
    username: entry.username,
    walletAddress: null,
    leaderboardName: null,
    avatar: entry.avatar,
    followerCount: null,
    pnl: null,
    roi: null,
    accountValue: null,
    watched: entry.watched,
    source: entry.source,
  };
}

export function commandTraderTargetOf(trader: CommandTrader): CommandTraderTarget {
  if (trader.userId !== null) return { userId: trader.userId };
  if (trader.address !== null && isValidAddress(trader.address)) return { address: trader.address };
  return null;
}

/**
 * 搜索结果显示前的意图过滤：`keepPreviousData` 会把上一个查询的行留一帧，
 * 地址直达只认粘贴的那一条，别拿旧文本结果冒充直达卡。
 */
export function commandTraderRowsForIntent(
  intent: SearchIntent,
  rows: readonly CommandTrader[],
): readonly CommandTrader[] {
  if (intent.kind !== "address") return rows;
  return rows.filter(
    (row) => row.address === intent.address || row.walletAddress === intent.address,
  );
}
