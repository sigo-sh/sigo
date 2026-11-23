// HL 卡片的线上形状（ADR-0221 §6：带命名空间的 `kind`，只做加法）。零依赖：`.` 门的解码器与壳读这份类型；
import type { ToolNetwork } from "@sigla/agent-tooling";

// 服务端出参 zod 在 `hlAccount.ts`，两边由类型断言对齐。卡片只带领域 ID 与照抄的展示字段，不带 URL。

/**
 * HL `candleSnapshot` 接受的全部周期（判官 info-endpoint#candle-snapshot；同 kernel `HL_CANDLE_INTERVALS`，bot 自持一份让 `.` 门
 * 零依赖）。契约 zod、卡片类型、线程解码器共用这一份。
 */
export const HL_CANDLE_INTERVALS = [
  "1m",
  "3m",
  "5m",
  "15m",
  "30m",
  "1h",
  "2h",
  "4h",
  "8h",
  "12h",
  "1d",
  "3d",
  "1w",
  "1M",
] as const;
export type HlCandleInterval = (typeof HL_CANDLE_INTERVALS)[number];

/** HL `portfolio` 的总账户区间（不含 `perp*` 子集）。 */
export const HL_PERFORMANCE_RANGES = ["day", "week", "month", "allTime"] as const;
export type HlPerformanceRange = (typeof HL_PERFORMANCE_RANGES)[number];

export interface HlAccountCardPosition {
  readonly coin: string;
  readonly side: "long" | "short";
  readonly size: string;
  readonly unrealizedPnlUsd: string | null;
  readonly roePct: string | null;
}

/** `hl__get_account` 的账户卡：权益 / 未实现 / 可提 + 全部 perp 仓位（壳逐行渲染、点进交易页）。 */
export interface HlAccountCard {
  readonly kind: "hl.account";
  readonly network: ToolNetwork;
  readonly equityUsd: string | null;
  readonly unrealizedPnlUsd: string | null;
  readonly withdrawableUsd: string;
  readonly positions: readonly HlAccountCardPosition[];
}

/** `hl.markets` / `hl.market` 卡里的市场条目：perp 的 base / quote 为 null；spot 的清洗不过也为 null（壳退回显示 coin）。 */
export interface HlCardMarket {
  readonly coin: string;
  readonly base: string | null;
  readonly quote: string | null;
  readonly markPx: string;
  readonly change24hPct: string | null;
}

/** `hl__get_markets` 的行情卡：一组市场（壳逐行渲染、点进看图 / 交易面）。 */
export interface HlMarketsCard {
  readonly kind: "hl.markets";
  readonly network: ToolNetwork;
  readonly marketType: "perp" | "spot";
  readonly markets: readonly HlCardMarket[];
}

/** `hl__get_market` 的单市场卡：行情 + 资金费（spot null）+ 价差。 */
export interface HlMarketCard extends HlCardMarket {
  readonly kind: "hl.market";
  readonly network: ToolNetwork;
  readonly marketType: "perp" | "spot";
  readonly fundingHourlyPct: string | null;
  readonly spreadPct: string | null;
}

/** `hl.orders` 卡里的一笔挂单 / 历史单：`px` = 触发单的触发价、否则限价；`status` 为 HL 原值。 */
export interface HlCardOrder {
  readonly marketType: "perp" | "spot";
  readonly coin: string;
  readonly base: string | null;
  readonly quote: string | null;
  readonly oid: number;
  readonly side: "buy" | "sell";
  readonly orderType: string;
  readonly size: string;
  readonly px: string;
  readonly status: string;
}

/** `hl.orders` 卡里一笔运行中的 TWAP。 */
export interface HlCardTwap {
  readonly marketType: "perp" | "spot";
  readonly coin: string;
  readonly base: string | null;
  readonly quote: string | null;
  readonly twapId: number;
  readonly side: "buy" | "sell";
  readonly size: string;
  readonly executedSize: string;
  readonly minutes: number;
}

/** `hl__get_orders` 的订单卡：至多前 N 笔（`totalOrders` 是本次结果的总笔数）+ 运行中的 TWAP（壳逐行渲染、点进交易页）。 */
export interface HlOrdersCard {
  readonly kind: "hl.orders";
  readonly network: ToolNetwork;
  readonly status: "open" | "history" | "lookup";
  readonly orders: readonly HlCardOrder[];
  readonly totalOrders: number;
  readonly twaps: readonly HlCardTwap[];
}

/** `hl.fills` 卡里的 perp 一行（USD）。 */
export interface HlCardPerpTrades {
  readonly coin: string;
  readonly fills: number;
  readonly volumeUsd: string;
  readonly netPnlUsd: string;
}

/** `hl.fills` 卡里的 spot 一行（名义额以 quote 计价）。 */
export interface HlCardSpotTrades {
  readonly coin: string;
  readonly base: string | null;
  readonly quote: string | null;
  readonly fills: number;
  readonly volume: string;
}

/** `hl__get_trade_history` 的复盘卡：按币聚合（各至多前 N 行）+ perp 净盈亏合计（只看 spot 时 null）。 */
export interface HlFillsCard {
  readonly kind: "hl.fills";
  readonly network: ToolNetwork;
  readonly days: number;
  readonly perp: readonly HlCardPerpTrades[];
  readonly spot: readonly HlCardSpotTrades[];
  readonly perpNetPnlUsd: string | null;
}

/** `hl__get_candles` 的走势卡：一个市场一个周期的收盘价序列（壳画走势线）+ 区间涨跌 / 高低（照抄十进制串）。 */
export interface HlCandlesCard {
  readonly kind: "hl.candles";
  readonly network: ToolNetwork;
  readonly marketType: "perp" | "spot";
  readonly coin: string;
  readonly base: string | null;
  readonly quote: string | null;
  readonly interval: HlCandleInterval;
  readonly closes: readonly string[];
  readonly periodChangePct: string | null;
  readonly periodHighPx: string | null;
  readonly periodLowPx: string | null;
}

/** `hl.traders` 卡里的 Sigla 身份：头像与展示名，形状与 `@sigla/users` 的公开用户同构（零依赖）。 */
export interface HlTraderCardUser {
  readonly userId: string;
  readonly username: string;
  readonly displayName: string | null;
  readonly avatar:
    | { readonly kind: "preset"; readonly id: "default" }
    | { readonly kind: "upload"; readonly url: string };
}

/** `hl.traders` 卡里的一行：排名 + 地址 + 榜单名 / 身份 + 窗口内 PnL / ROI / 成交额。 */
export interface HlTradersCardRow {
  readonly rank: number;
  readonly address: string;
  readonly leaderboardName: string | null;
  readonly user: HlTraderCardUser | null;
  readonly pnlUsd: string;
  readonly roiPct: string;
  readonly volumeUsd: string;
  readonly accountValueUsd: string;
}

/** `hl__get_leaderboard` 的交易员卡：按窗口 + 指标排出的榜单（壳逐行点进交易员页、底部进 Leaderboard）。 */
export interface HlTradersCard {
  readonly kind: "hl.traders";
  readonly network: ToolNetwork;
  readonly window: "day" | "week" | "month" | "allTime";
  readonly metric: "pnl" | "roi" | "volume";
  readonly rows: readonly HlTradersCardRow[];
}

/** `hl__get_portfolio_performance` 的表现卡：一个区间的账户价值 / 盈亏 / 最大回撤 / 成交额（壳点进 Portfolio）。 */
export interface HlPerformanceCard {
  readonly kind: "hl.performance";
  readonly network: ToolNetwork;
  readonly range: HlPerformanceRange;
  readonly accountValueUsd: string;
  readonly pnlUsd: string;
  readonly pnlChangePct: string | null;
  readonly maxDrawdownPct: string;
  readonly volumeUsd: string;
}
