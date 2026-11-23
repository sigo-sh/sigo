// HL 读 tool 的线程卡片（`hl.*`，SIG-234 从核心 `threadModel` 迁来：卡由持有 HL 读 tool 的 context 发布解码与去重键，两壳把各 context 的登记合成一张
// 表交给 `@sigla/agent-tooling` 的 `threadCardsOf`）。wire 上的卡片服务端出口已按 zod 校验过，这里只做「形状不对就不渲染」的防线（不猜、不补），按
// 白名单字段重建。卡片只带领域 ID 与照抄的展示字段——路由一律由壳的 `botCardHref` 推出。
import type { ThreadCardKinds } from "@sigla/agent-tooling";
import { isOneOf } from "@sigla/shared-kernel/server";

import {
  HL_CANDLE_INTERVALS,
  HL_PERFORMANCE_RANGES,
  type HlAccountCard,
  type HlAccountCardPosition,
  type HlCandlesCard,
  type HlCardMarket,
  type HlCardOrder,
  type HlCardPerpTrades,
  type HlCardSpotTrades,
  type HlCardTwap,
  type HlFillsCard,
  type HlMarketCard,
  type HlMarketsCard,
  type HlOrdersCard,
  type HlPerformanceCard,
  type HlTraderCardUser,
  type HlTradersCard,
  type HlTradersCardRow,
} from "../tools/hlCards";
import { LEADERBOARD_METRICS, LEADERBOARD_WINDOWS } from "../tools/hlLeaderboard";

/** HL 读 tool 带出的卡片。 */
export type HlThreadCard =
  | HlAccountCard
  | HlMarketsCard
  | HlMarketCard
  | HlOrdersCard
  | HlFillsCard
  | HlCandlesCard
  | HlPerformanceCard
  | HlTradersCard;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function isTextOrNull(value: unknown): value is string | null {
  return value === null || isText(value);
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1;
}

function decodeHlAccountPosition(value: unknown): HlAccountCardPosition | null {
  if (!isRecord(value) || !isText(value["coin"]) || !isText(value["size"])) return null;
  const side = value["side"];
  const unrealizedPnlUsd = value["unrealizedPnlUsd"];
  const roePct = value["roePct"];
  if (side !== "long" && side !== "short") return null;
  if (!isTextOrNull(unrealizedPnlUsd) || !isTextOrNull(roePct)) return null;
  return { coin: value["coin"], side, size: value["size"], unrealizedPnlUsd, roePct };
}

function decodeHlAccountCard(value: Record<string, unknown>): HlAccountCard | null {
  const { network, equityUsd, unrealizedPnlUsd, withdrawableUsd, positions } = value;
  if (network !== "mainnet" && network !== "testnet") return null;
  if (!isTextOrNull(equityUsd) || !isTextOrNull(unrealizedPnlUsd) || !isText(withdrawableUsd)) {
    return null;
  }
  if (!Array.isArray(positions)) return null;
  const rows = positions.map(decodeHlAccountPosition);
  if (rows.some((row) => row === null)) return null;
  return {
    kind: "hl.account",
    network,
    equityUsd,
    unrealizedPnlUsd,
    withdrawableUsd,
    positions: rows as HlAccountCardPosition[],
  };
}

function isNetwork(value: unknown): value is HlAccountCard["network"] {
  return value === "mainnet" || value === "testnet";
}

function isMarketType(value: unknown): value is HlMarketsCard["marketType"] {
  return value === "perp" || value === "spot";
}

function decodeHlCardMarket(value: unknown): HlCardMarket | null {
  if (!isRecord(value)) return null;
  const { coin, base, quote, markPx, change24hPct } = value;
  if (!isText(coin) || !isText(markPx)) return null;
  if (!isTextOrNull(base) || !isTextOrNull(quote) || !isTextOrNull(change24hPct)) return null;
  return { coin, base, quote, markPx, change24hPct };
}

function decodeHlMarketsCard(value: Record<string, unknown>): HlMarketsCard | null {
  const { network, marketType, markets } = value;
  if (!isNetwork(network) || !isMarketType(marketType) || !Array.isArray(markets)) return null;
  const rows = markets.map(decodeHlCardMarket);
  if (rows.some((row) => row === null)) return null;
  return { kind: "hl.markets", network, marketType, markets: rows as HlCardMarket[] };
}

function decodeHlMarketCard(value: Record<string, unknown>): HlMarketCard | null {
  const { network, marketType, fundingHourlyPct, spreadPct } = value;
  const market = decodeHlCardMarket(value);
  if (market === null || !isNetwork(network) || !isMarketType(marketType)) return null;
  if (!isTextOrNull(fundingHourlyPct) || !isTextOrNull(spreadPct)) return null;
  return { kind: "hl.market", network, marketType, ...market, fundingHourlyPct, spreadPct };
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isSide(value: unknown): value is HlCardOrder["side"] {
  return value === "buy" || value === "sell";
}

/** 卡片条目的市场标识（perp base / quote 为 null）；形状不对 → null。 */
function decodeMarketId(
  value: Record<string, unknown>,
): Pick<HlCardOrder, "marketType" | "coin" | "base" | "quote"> | null {
  const { marketType, coin, base, quote } = value;
  if (!isMarketType(marketType) || !isText(coin) || !isTextOrNull(base) || !isTextOrNull(quote)) {
    return null;
  }
  return { marketType, coin, base, quote };
}

/** 逐条解码；任一条坏 → 整张卡坏（不猜、不补）。 */
function decodeAll<T>(value: unknown, decode: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(value)) return null;
  const items = value.map(decode);
  return items.some((item) => item === null) ? null : (items as T[]);
}

function decodeHlCardOrder(value: unknown): HlCardOrder | null {
  if (!isRecord(value)) return null;
  const id = decodeMarketId(value);
  const { oid, side, orderType, size, px, status } = value;
  if (id === null || !isCount(oid) || !isSide(side)) return null;
  if (!isText(orderType) || !isText(size) || !isText(px) || !isText(status)) return null;
  return { ...id, oid, side, orderType, size, px, status };
}

function decodeHlCardTwap(value: unknown): HlCardTwap | null {
  if (!isRecord(value)) return null;
  const id = decodeMarketId(value);
  const { twapId, side, size, executedSize, minutes } = value;
  if (id === null || !isCount(twapId) || !isSide(side) || !isCount(minutes)) return null;
  if (!isText(size) || !isText(executedSize)) return null;
  return { ...id, twapId, side, size, executedSize, minutes };
}

function decodeHlOrdersCard(value: Record<string, unknown>): HlOrdersCard | null {
  const { network, status, totalOrders } = value;
  if (!isNetwork(network) || !isCount(totalOrders)) return null;
  if (status !== "open" && status !== "history" && status !== "lookup") return null;
  const orders = decodeAll(value["orders"], decodeHlCardOrder);
  const twaps = decodeAll(value["twaps"], decodeHlCardTwap);
  if (orders === null || twaps === null) return null;
  return { kind: "hl.orders", network, status, orders, totalOrders, twaps };
}

function decodeHlCardPerpTrades(value: unknown): HlCardPerpTrades | null {
  if (!isRecord(value)) return null;
  const { coin, fills, volumeUsd, netPnlUsd } = value;
  if (!isText(coin) || !isCount(fills) || !isText(volumeUsd) || !isText(netPnlUsd)) return null;
  return { coin, fills, volumeUsd, netPnlUsd };
}

function decodeHlCardSpotTrades(value: unknown): HlCardSpotTrades | null {
  if (!isRecord(value)) return null;
  const { coin, base, quote, fills, volume } = value;
  if (!isText(coin) || !isTextOrNull(base) || !isTextOrNull(quote)) return null;
  if (!isCount(fills) || !isText(volume)) return null;
  return { coin, base, quote, fills, volume };
}

function decodeHlFillsCard(value: Record<string, unknown>): HlFillsCard | null {
  const { network, days, perpNetPnlUsd } = value;
  if (!isNetwork(network) || !isCount(days) || !isTextOrNull(perpNetPnlUsd)) return null;
  const perp = decodeAll(value["perp"], decodeHlCardPerpTrades);
  const spot = decodeAll(value["spot"], decodeHlCardSpotTrades);
  if (perp === null || spot === null) return null;
  return { kind: "hl.fills", network, days, perp, spot, perpNetPnlUsd };
}

function decodeHlCandlesCard(value: Record<string, unknown>): HlCandlesCard | null {
  const { network, interval, periodChangePct, periodHighPx, periodLowPx } = value;
  const id = decodeMarketId(value);
  if (id === null || !isNetwork(network)) return null;
  if (!isOneOf(HL_CANDLE_INTERVALS, interval)) return null;
  if (!isTextOrNull(periodChangePct) || !isTextOrNull(periodHighPx) || !isTextOrNull(periodLowPx)) {
    return null;
  }
  const closes = decodeAll(value["closes"], (item) => (isText(item) ? item : null));
  if (closes === null) return null;
  return {
    kind: "hl.candles",
    network,
    ...id,
    interval,
    closes,
    periodChangePct,
    periodHighPx,
    periodLowPx,
  };
}

function decodeHlPerformanceCard(value: Record<string, unknown>): HlPerformanceCard | null {
  const { network, range, accountValueUsd, pnlUsd, pnlChangePct, maxDrawdownPct, volumeUsd } =
    value;
  if (!isNetwork(network) || !isOneOf(HL_PERFORMANCE_RANGES, range)) return null;
  if (!isText(accountValueUsd) || !isText(pnlUsd) || !isTextOrNull(pnlChangePct)) return null;
  if (!isText(maxDrawdownPct) || !isText(volumeUsd)) return null;
  return {
    kind: "hl.performance",
    network,
    range,
    accountValueUsd,
    pnlUsd,
    pnlChangePct,
    maxDrawdownPct,
    volumeUsd,
  };
}

function decodeHlTraderCardUser(value: unknown): HlTraderCardUser | null {
  if (!isRecord(value)) return null;
  const { userId, username, displayName, avatar } = value;
  if (!isText(userId) || !isText(username) || !isTextOrNull(displayName)) return null;
  if (!isRecord(avatar) || (avatar["kind"] !== "preset" && avatar["kind"] !== "upload"))
    return null;
  if (avatar["kind"] === "preset") {
    if (avatar["id"] !== "default") return null;
    return { userId, username, displayName, avatar: { kind: "preset", id: "default" } };
  }
  if (!isText(avatar["url"])) return null;
  return { userId, username, displayName, avatar: { kind: "upload", url: avatar["url"] } };
}

function decodeHlTradersCardRow(value: unknown): HlTradersCardRow | null {
  if (!isRecord(value)) return null;
  const { rank, address, leaderboardName, pnlUsd, roiPct, volumeUsd, accountValueUsd } = value;
  if (!isPositiveInt(rank) || !isText(address) || !isTextOrNull(leaderboardName)) return null;
  if (!isText(pnlUsd) || !isText(roiPct) || !isText(volumeUsd) || !isText(accountValueUsd)) {
    return null;
  }
  const user = value["user"] === null ? null : decodeHlTraderCardUser(value["user"]);
  if (value["user"] !== null && user === null) return null;
  return { rank, address, leaderboardName, user, pnlUsd, roiPct, volumeUsd, accountValueUsd };
}

function decodeHlTradersCard(value: Record<string, unknown>): HlTradersCard | null {
  const { network, window, metric } = value;
  if (!isNetwork(network) || !isOneOf(LEADERBOARD_WINDOWS, window)) return null;
  if (!isOneOf(LEADERBOARD_METRICS, metric)) return null;
  const rows = decodeAll(value["rows"], decodeHlTradersCardRow);
  if (rows === null) return null;
  return { kind: "hl.traders", network, window, metric, rows };
}

/** 市场条目的显示名：spot 有 base / quote 时 `BASE/QUOTE`，否则 coin（perp ticker / spot `@N`）。 */
export function hlCardMarketLabel(market: Pick<HlCardMarket, "coin" | "base" | "quote">): string {
  return market.base !== null && market.quote !== null
    ? `${market.base}/${market.quote}`
    : market.coin;
}

function usd(value: string | null): string {
  return value === null ? "—" : `$${value}`;
}

function signedPct(value: string | null): string {
  if (value === null) return "—";
  return value.startsWith("-") ? `${value}%` : `+${value}%`;
}

function count(n: number, noun: string): string {
  return `${String(n)} ${noun}${n === 1 ? "" : "s"}`;
}

/** `hl.*` 卡片 kind 的登记（解码 + 去重键 + 一行纯文字摘要）。 */
export const HL_THREAD_CARD_KINDS: ThreadCardKinds<HlThreadCard> = {
  "hl.account": {
    decode: decodeHlAccountCard,
    key: (card: HlAccountCard) => `hl.account:${card.network}`,
    summary: (card: HlAccountCard) =>
      `Account (${card.network}): equity ${usd(card.equityUsd)}, unrealized PnL ${usd(card.unrealizedPnlUsd)}, ${count(card.positions.length, "position")}`,
  },
  "hl.markets": {
    decode: decodeHlMarketsCard,
    key: (card: HlMarketsCard) =>
      `hl.markets:${card.network}:${card.marketType}:${card.markets.map((m) => m.coin).join(",")}`,
    summary: (card: HlMarketsCard) =>
      `Markets (${card.marketType}): ${card.markets
        .slice(0, 5)
        .map((market) => `${market.coin} ${market.markPx}`)
        .join(
          ", ",
        )}${card.markets.length > 5 ? ` and ${String(card.markets.length - 5)} more` : ""}`,
  },
  "hl.market": {
    decode: decodeHlMarketCard,
    key: (card: HlMarketCard) => `hl.market:${card.network}:${card.marketType}:${card.coin}`,
    summary: (card: HlMarketCard) => `${card.coin} (${card.marketType}): mark ${card.markPx}`,
  },
  "hl.orders": {
    decode: decodeHlOrdersCard,
    key: (card: HlOrdersCard) =>
      `hl.orders:${card.network}:${card.status}:${[
        ...card.orders.map((order) => order.oid),
        ...card.twaps.map((twap) => twap.twapId),
      ].join(",")}`,
    summary: (card: HlOrdersCard) =>
      `Orders (${card.status}): ${count(card.totalOrders, "order")}${card.twaps.length > 0 ? `, ${count(card.twaps.length, "TWAP")}` : ""}`,
  },
  "hl.fills": {
    decode: decodeHlFillsCard,
    key: (card: HlFillsCard) =>
      `hl.fills:${card.network}:${String(card.days)}:${[
        ...card.perp.map((row) => row.coin),
        ...card.spot.map((row) => row.coin),
      ].join(",")}`,
    summary: (card: HlFillsCard) =>
      `Trades (last ${String(card.days)}d): ${count(card.perp.length + card.spot.length, "market")}${card.perpNetPnlUsd === null ? "" : `, perp net PnL ${usd(card.perpNetPnlUsd)}`}`,
  },
  "hl.candles": {
    decode: decodeHlCandlesCard,
    key: (card: HlCandlesCard) =>
      `hl.candles:${card.network}:${card.marketType}:${card.coin}:${card.interval}`,
    summary: (card: HlCandlesCard) =>
      `${card.coin} ${card.interval} chart: ${signedPct(card.periodChangePct)}`,
  },
  "hl.performance": {
    decode: decodeHlPerformanceCard,
    key: (card: HlPerformanceCard) => `hl.performance:${card.network}:${card.range}`,
    summary: (card: HlPerformanceCard) =>
      `Performance (${card.range}): PnL ${usd(card.pnlUsd)}, account value ${usd(card.accountValueUsd)}`,
  },
  "hl.traders": {
    decode: decodeHlTradersCard,
    key: (card: HlTradersCard) =>
      `hl.traders:${card.network}:${card.window}:${card.metric}:${card.rows
        .map((row) => row.address)
        .join(",")}`,
    summary: (card: HlTradersCard) =>
      `Top traders (${card.window}, by ${card.metric}): ${count(card.rows.length, "trader")}`,
  },
};
