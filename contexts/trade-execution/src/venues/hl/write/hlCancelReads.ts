import { passesSymbolWhitelist } from "@sigla/agent-tooling";
import type { Address } from "@sigla/shared-kernel/server";

import type {
  Cancelable,
  CancelPick,
  CancelReadBackTwap,
  CancelSelection,
} from "../calculators/hlCancel";
import { summarizeTwapSlices } from "../calculators/twapProgress";
import { resolveSpotMarket } from "../read/hlMarketMappers";
import { runningTwaps, type TwapEventLike } from "../read/hlOrderMappers";
import { resolveCoin } from "../read/hlPerpMappers";
import type { HlReaders } from "../read/hlReaders";
import type { HlCancelOrdersInput } from "../tools/hlCancelOrders";

// 撤单写服务的读侧（SIGLA-1836）：此刻可撤的挂单 + 运行中 TWAP（建快照用）、入参 → 选择、TWAP 回读。只经 perps / spot `/server`
// 门的读。

/** 此刻可撤的：主 DEX perp + spot 挂单 + 运行中 TWAP；附「请求的 coin → wire coin 集合」解析。 */
export async function readCancelables(readers: HlReaders, owner: Address) {
  const [markets, spotMarkets, perpOrders, spotOrders, perpTwaps, spotTwaps] = await Promise.all([
    readers.perpOrderMarkets(),
    readers.spotMarkets(),
    readers.perpOpenOrders(owner),
    readers.spotOpenOrders(owner),
    readers.perpTwapHistory(owner),
    readers.spotTwapHistory(owner),
  ]);
  const spotOf = (coin: string) => spotMarkets.find((market) => market.wsCoin === coin);
  const spotLabel = (coin: string) => {
    const market = spotOf(coin);
    return market !== undefined &&
      passesSymbolWhitelist(market.base) &&
      passesSymbolWhitelist(market.quote)
      ? `${market.base}/${market.quote}`
      : coin;
  };
  const items: Cancelable[] = [];
  for (const order of perpOrders) {
    const market = markets.get(order.coin);
    if (market === undefined) continue;
    items.push({
      target: {
        kind: "order",
        marketType: "perp",
        coin: order.coin,
        asset: market.assetIndex,
        oid: order.oid,
      },
      cloid: order.cloid ?? null,
      row: {
        kind: "order",
        id: order.oid,
        marketType: "perp",
        label: order.coin,
        side: order.side,
        orderType: order.orderType,
        limitPx: order.limitPx,
        triggerPx: order.triggerCondition === "N/A" ? null : order.triggerPx,
        size: order.sz,
        reduceOnly: order.reduceOnly,
      },
    });
  }
  for (const order of spotOrders) {
    const market = spotOf(order.coin);
    if (market === undefined) continue;
    items.push({
      target: {
        kind: "order",
        marketType: "spot",
        coin: order.coin,
        asset: 10_000 + market.assetIndex,
        oid: order.oid,
      },
      cloid: order.cloid,
      row: {
        kind: "order",
        id: order.oid,
        marketType: "spot",
        label: spotLabel(order.coin),
        side: order.side,
        orderType: order.orderType,
        limitPx: order.limitPx,
        triggerPx: order.isTrigger ? order.triggerPx : null,
        size: order.sz,
        reduceOnly: order.reduceOnly,
      },
    });
  }
  for (const twap of runningTwaps(perpTwaps)) {
    const market = markets.get(twap.state.coin);
    if (market === undefined) continue;
    items.push(twapItem("perp", twap, market.assetIndex, twap.state.coin));
  }
  for (const twap of runningTwaps(spotTwaps)) {
    const market = spotOf(twap.state.coin);
    if (market === undefined) continue;
    items.push(twapItem("spot", twap, 10_000 + market.assetIndex, spotLabel(twap.state.coin)));
  }
  const coinsOf = (requested: string, marketType: "perp" | "spot" | null): ReadonlySet<string> => {
    const coins = new Set<string>();
    if (marketType !== "spot") {
      const perp = resolveCoin(markets, requested);
      if (perp !== null) coins.add(perp);
    }
    if (marketType !== "perp") {
      const spot = resolveSpotMarket(spotMarkets, requested);
      if (spot !== null) coins.add(spot.wsCoin);
    }
    return coins;
  };
  return { items, coinsOf };
}

function twapItem(
  marketType: "perp" | "spot",
  twap: TwapEventLike & { readonly twapId: number },
  asset: number,
  label: string,
): Cancelable {
  return {
    target: { kind: "twap", marketType, coin: twap.state.coin, asset, twapId: twap.twapId },
    cloid: null,
    row: {
      kind: "twap",
      id: twap.twapId,
      marketType,
      label,
      side: twap.state.side,
      orderType: null,
      limitPx: null,
      triggerPx: null,
      size: twap.state.sz,
      reduceOnly: twap.state.reduceOnly ?? false,
    },
  };
}

/**
 * `twapHistory` 该 twapId 最新一条事件 + 子单累计成交量。`time` 文档示例是秒级（https://hyperliquid.gitbook.io/hyperliquid-docs/
 * for-developers/api/info-endpoint#retrieve-a-users-twap-history）；量级判一下再换毫秒。
 */
export function twapReadBackOf(
  history: ReadonlyArray<{
    readonly time: number;
    readonly status: string;
    readonly twapId?: number;
  }>,
  slices: ReadonlyArray<{ readonly twapId: number; readonly px: string; readonly sz: string }>,
  twapId: number,
): CancelReadBackTwap | null {
  let latest: { readonly time: number; readonly status: string } | null = null;
  for (const event of history) {
    if (event.twapId !== twapId) continue;
    if (latest === null || event.time >= latest.time) latest = event;
  }
  if (latest === null) return null;
  const progress = summarizeTwapSlices(slices.filter((slice) => slice.twapId === twapId));
  return {
    status: latest.status,
    timeMs: latest.time < 1e12 ? latest.time * 1000 : latest.time,
    executedSize: progress.executedSize.toFixed(),
  };
}

type SelectionOutcome =
  | { readonly ok: true; readonly selection: CancelSelection; readonly coinFilter: string | null }
  | { readonly ok: false; readonly coin: string };

/** 入参 → 选择：请求的 coin 规范成 wire coin 集合（perp ticker / spot `@N`；对不上任何市场即 `unknown_instrument`）。 */
export function selectionOf(
  input: HlCancelOrdersInput,
  coinsOf: (requested: string, marketType: "perp" | "spot" | null) => ReadonlySet<string>,
): SelectionOutcome {
  if (input.all === true) {
    if (input.coin === undefined)
      return {
        ok: true,
        selection: { all: true, coins: null, marketType: input.marketType ?? null },
        coinFilter: null,
      };
    const coins = coinsOf(input.coin, input.marketType ?? null);
    if (coins.size === 0) return { ok: false, coin: input.coin };
    return {
      ok: true,
      selection: { all: true, coins, marketType: input.marketType ?? null },
      coinFilter: [...coins].sort().join(","),
    };
  }
  const picks: CancelPick[] = [];
  for (const order of input.orders ?? []) {
    const coins = coinsOf(order.coin, null);
    if (coins.size === 0) return { ok: false, coin: order.coin };
    if (order.oid !== undefined) picks.push({ coins, oid: order.oid });
    else if (order.cloid !== undefined) picks.push({ coins, cloid: order.cloid });
    else if (order.twapId !== undefined) picks.push({ coins, twapId: order.twapId });
  }
  return { ok: true, selection: { all: false, picks }, coinFilter: null };
}
