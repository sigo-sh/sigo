import { passesSymbolWhitelist } from "@sigla/agent-tooling";
import type { Address } from "@sigla/shared-kernel/server";

import type { ModifyCandidate, ModifyMarket } from "../calculators/hlModify";
import type { HlModifyIntent } from "../protocol/hlModifyProtocol";
import type { HlReaders } from "../read/hlReaders";

// 改单写服务的读侧（SIGLA-1837）：此刻的主 DEX perp + spot 挂单（建快照 / 批准时重读剩余量）、各币 mark 与杠杆。只经 perps / spot
// `/server` 门的读。

/** 此刻能点名的挂单（不含父单未成交时附带的 TP/SL 腿：它们不在顶层挂单里）。 */
export async function readModifyCandidates(
  readers: HlReaders,
  owner: Address,
): Promise<ModifyCandidate[]> {
  const [markets, spotMarkets, perpOrders, spotOrders] = await Promise.all([
    readers.perpOrderMarkets(),
    readers.spotMarkets(),
    readers.perpOpenOrders(owner),
    readers.spotOpenOrders(owner),
  ]);
  const candidates: ModifyCandidate[] = [];
  for (const order of perpOrders) {
    const market = markets.get(order.coin);
    if (market === undefined) continue;
    candidates.push({
      oid: order.oid,
      cloid: order.cloid ?? null,
      marketType: "perp",
      coin: order.coin,
      asset: market.assetIndex,
      label: order.coin,
      side: order.side,
      orderType: order.orderType,
      isTrigger: order.triggerCondition !== "N/A",
      reduceOnly: order.reduceOnly,
      isPositionTpsl: order.isPositionTpsl,
      limitPx: order.limitPx,
      sz: order.sz,
      triggerPx: order.triggerPx,
    });
  }
  for (const order of spotOrders) {
    const market = spotMarkets.find((candidate) => candidate.wsCoin === order.coin);
    if (market === undefined) continue;
    candidates.push({
      oid: order.oid,
      cloid: order.cloid,
      marketType: "spot",
      coin: order.coin,
      asset: 10_000 + market.assetIndex,
      label:
        passesSymbolWhitelist(market.base) && passesSymbolWhitelist(market.quote)
          ? `${market.base}/${market.quote}`
          : order.coin,
      side: order.side,
      orderType: order.orderType,
      isTrigger: order.isTrigger,
      reduceOnly: order.reduceOnly,
      isPositionTpsl: order.isPositionTpsl,
      limitPx: order.limitPx,
      sz: order.sz,
      triggerPx: order.triggerPx,
    });
  }
  return candidates;
}

/** 意图涉及的各币：现读 mark（perp `metaAndAssetCtxs` / spot ctx）+ perp 开仓方向的当前杠杆（读不到不挡，HL 自己按保证金判）。 */
export async function readModifyMarkets(
  readers: HlReaders,
  owner: Address,
  intent: HlModifyIntent,
): Promise<Map<string, ModifyMarket>> {
  const [markets, spotMarkets] = await Promise.all([
    readers.perpOrderMarkets(),
    intent.targets.some((target) => target.marketType === "spot")
      ? readers.spotMarkets()
      : Promise.resolve([]),
  ]);
  const out = new Map<string, ModifyMarket>();
  // 只有限价改价要判「会不会立即成交」：那几个币才读盘口（一次 `l2Book` 权重 2）
  const needsBook = (coin: string) =>
    intent.targets.some(
      (target) => target.coin === coin && target.kind === "limit" && target.to.limitPx !== null,
    );
  for (const target of intent.targets) {
    if (out.has(target.coin)) continue;
    if (target.marketType === "perp") {
      const market = markets.get(target.coin);
      if (market === undefined) continue;
      let leverage: number | null = null;
      if (!target.reduceOnly)
        leverage = await readers
          .tradeCapacity(owner, target.coin)
          .then((capacity) => capacity.tradingMode.leverage)
          .catch(() => null);
      const book = needsBook(target.coin)
        ? await readers.perpBook(target.coin).catch(() => undefined)
        : undefined;
      out.set(target.coin, {
        szDecimals: market.szDecimals,
        markPx: market.markPx,
        leverage,
        ...bboOf(book),
      });
      continue;
    }
    const spot = spotMarkets.find((candidate) => candidate.wsCoin === target.coin);
    if (spot === undefined || spot.ticker === null) continue;
    const book = needsBook(target.coin)
      ? await readers.spotBook(target.coin).catch(() => undefined)
      : undefined;
    out.set(target.coin, {
      szDecimals: spot.szDecimals,
      markPx: spot.ticker.markPx.toFixed(),
      leverage: null,
      ...bboOf(book),
    });
  }
  return out;
}

/** 一次 `l2Book` 快照 → 最优买卖价（单边空 / 没读为 null）。 */
function bboOf(
  book:
    | {
        readonly bids: ReadonlyArray<{ readonly px: string }>;
        readonly asks: ReadonlyArray<{ readonly px: string }>;
      }
    | undefined,
): { readonly bestBid: string | null; readonly bestAsk: string | null } {
  return { bestBid: book?.bids[0]?.px ?? null, bestAsk: book?.asks[0]?.px ?? null };
}
