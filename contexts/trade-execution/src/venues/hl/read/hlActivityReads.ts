import {
  ConnectorToolError,
  hlDecimal,
  toUsd,
  type CommonToolErrorCode,
} from "@sigla/agent-tooling";
import { summarizeTradesByCoin, totalTradeSummary } from "@sigla/perps/server";
import type { Cloid } from "@sigla/shared-kernel/server";
import { summarizeSpotTradesByCoin, type SpotMarketSnapshot } from "@sigla/spot/server";

import type { HlFillsCard, HlOrdersCard } from "../tools/hlCards";
import type { HlMarketType } from "../tools/hlMarkets";
import {
  HL_ORDERS_CARD_MAX,
  type HlOrderRow,
  type HlOrdersInput,
  type HlOrdersOutput,
  type HlTwapRow,
} from "../tools/hlOrders";
import {
  HL_FILLS_CARD_MAX,
  type HlFillRow,
  type HlTradeHistoryInput,
  type HlTradeHistoryOutput,
} from "../tools/hlTradeHistory";
import { resolveSpotMarket } from "./hlMarketMappers";
import {
  cardOrderOf,
  cardSymbols,
  cardTwapOf,
  latestPerOrder,
  newestPlacedFirst,
  NO_SYMBOLS,
  perpFillRow,
  perpOrderRow,
  runningTwaps,
  spotFillOf,
  spotFillRow,
  spotOrderRow,
  spotSliceFillOf,
  twapRow,
  type MarketSymbols,
  type SpotFillLike,
} from "./hlOrderMappers";
import { resolveCoin } from "./hlPerpMappers";
import type { HlReaders } from "./hlReaders";
import type { HlReadContext, HlToolBody } from "./HlReadService";
import { DAY_MS } from "./hlTime";

// `hl__get_orders` / `hl__get_trade_history` 的用例（SIGLA-1823，`HlReadService` 分派进来）：perp 侧经 perps `/server` 门
// 只读主 DEX，spot 侧经 spot `/server` 门只读现货；两侧发出的 `/info` 请求体相同，bot 的 InfoClient 在途合并只打一次上游。
// 本层零金融算术：按币聚合与 TWAP 进度来自 domain 公式，这里只挑字段、去重、排序、截断。

const MAX_SAFE_OID = BigInt(Number.MAX_SAFE_INTEGER);

export class HlActivityReads {
  private readonly readers: HlReaders;
  private readonly now: () => number;

  constructor(readers: HlReaders, now: () => number) {
    this.readers = readers;
    this.now = now;
  }

  /**
   * 市场范围（`marketType` + 可选 `coin`）→ 两侧各自要读的 HL coin：`null` = 这一侧不读；`"*"` = 这一侧全部。不给
   * `marketType` 时 `coin` 两侧都试（`HYPE` = HYPE perp + HYPE/USDC spot），两侧都解析不出 → `unknown_instrument`。
   */
  private async scopeOf(
    marketType: HlMarketType | undefined,
    requested: string | undefined,
  ): Promise<{ perp: string | null; spot: string | null; spotMarkets: SpotMarkets }> {
    const wantsPerp = marketType !== "spot";
    const wantsSpot = marketType !== "perp";
    const [ctxs, spotMarkets] = await Promise.all([
      wantsPerp && requested !== undefined ? this.readers.assetCtxs() : undefined,
      wantsSpot ? this.readers.spotMarkets() : [],
    ]);
    if (requested === undefined) {
      return { perp: wantsPerp ? ALL : null, spot: wantsSpot ? ALL : null, spotMarkets };
    }
    const perp = ctxs === undefined ? null : resolveCoin(ctxs, requested);
    const spot = wantsSpot ? (resolveSpotMarket(spotMarkets, requested)?.wsCoin ?? null) : null;
    if (perp === null && spot === null) {
      throw new ConnectorToolError<CommonToolErrorCode>(
        "unknown_instrument",
        `${requested} is not a Hyperliquid main-dex perp or spot market`,
      );
    }
    return { perp, spot, spotMarkets };
  }

  /**
   * 订单：`open` = 挂单（`frontendOpenOrders`）+ 运行中的 TWAP（`twapHistory` 最新事件 + 子单成交累加进度）；`history` =
   * `historicalOrders` 每单最新状态；给 `oid` / `cloid` = `orderStatus` 单查（perp / spot 两侧同一请求体，在途合并只打一次）。
   */
  async orders(input: HlOrdersInput, context: HlReadContext): Promise<HlToolBody<HlOrdersOutput>> {
    if (input.oid !== undefined && input.cloid !== undefined) {
      throw new ConnectorToolError<CommonToolErrorCode>(
        "invalid_input",
        "pass oid or cloid, not both",
      );
    }
    if (input.cloid !== undefined && BigInt(input.cloid) <= MAX_SAFE_OID) {
      // SDK 的 `orderStatus.oid` 是 `UnsignedInteger | Cloid` 联合、先试整数：数值落在安全整数内的 hex 串会被 `toNumber`
      // 成 oid 发出（`0x…4211` → 16913），查到的是另一笔单。随机生成的 128 位 cloid 撞不上；撞上的宁可拒绝也不答错。
      throw new ConnectorToolError<CommonToolErrorCode>(
        "invalid_input",
        "this cloid is numerically too small to look up unambiguously; look the order up by oid instead",
      );
    }
    const owner = context.owner;
    const lookupId = input.oid ?? (input.cloid as Cloid | undefined);
    if (lookupId !== undefined) return this.lookup(input, lookupId, context);
    const scope = await this.scopeOf(input.marketType, input.coin);
    const symbolsOf = spotSymbolsOf(scope.spotMarkets);
    let status: "open" | "history";
    let rows: HlOrderRow[];
    let twaps: HlTwapRow[] | null = null;
    if (input.status === "history") {
      status = "history";
      const [perp, spot] = await Promise.all([
        scope.perp === null ? [] : this.readers.perpOrderHistory(owner),
        scope.spot === null ? [] : this.readers.spotOrderHistory(owner),
      ]);
      rows = latestPerOrder(
        [
          ...perp.map((entry) => perpOrderRow(entry.order, entry)),
          ...spot.map((entry) => spotOrderRow(entry.order, entry, symbolsOf(entry.order.coin))),
        ].filter((row) => inScope(row, scope)),
      );
    } else {
      status = "open";
      const [perpOrders, spotOrders, perpTwaps, spotTwaps, perpSlices, spotSlices] =
        await Promise.all([
          scope.perp === null ? [] : this.readers.perpOpenOrders(owner),
          scope.spot === null ? [] : this.readers.spotOpenOrders(owner),
          scope.perp === null ? [] : this.readers.perpTwapHistory(owner),
          scope.spot === null ? [] : this.readers.spotTwapHistory(owner),
          scope.perp === null ? [] : this.readers.perpTwapSliceFills(owner),
          scope.spot === null ? [] : this.readers.spotTwapSliceFills(owner),
        ]);
      rows = [
        ...perpOrders.map((order) =>
          perpOrderRow(order, { status: "open", statusTimestamp: order.timestamp }),
        ),
        ...spotOrders.map((order) =>
          spotOrderRow(
            order,
            { status: "open", statusTimestamp: order.timestamp },
            symbolsOf(order.coin),
          ),
        ),
      ]
        .filter((row) => inScope(row, scope))
        .sort(newestPlacedFirst);
      const slicesOf = <S extends { readonly twapId: number }>(
        twapId: number,
        slices: ReadonlyArray<S>,
      ) => slices.filter((slice) => slice.twapId === twapId);
      const perpSliceRows = perpSlices.map(({ twapId, fill }) => ({
        twapId,
        px: fill.px,
        sz: fill.sz,
      }));
      twaps = [
        ...runningTwaps(perpTwaps).map((event) =>
          twapRow("perp", event, slicesOf(event.twapId, perpSliceRows), NO_SYMBOLS),
        ),
        ...runningTwaps(spotTwaps).map((event) =>
          twapRow("spot", event, slicesOf(event.twapId, spotSlices), symbolsOf(event.state.coin)),
        ),
      ].filter((row) => inScope(row, scope));
    }
    const shown = rows.slice(0, input.limit);
    return {
      ...(shown.length < rows.length
        ? { truncated: { shown: shown.length, total: rows.length } }
        : {}),
      status,
      marketType: input.marketType ?? null,
      orders: shown,
      twaps,
      lookup: null,
      cards: [
        {
          kind: "hl.orders",
          network: context.network,
          status,
          orders: shown.slice(0, HL_ORDERS_CARD_MAX).map(cardOrderOf),
          totalOrders: rows.length,
          twaps: (twaps ?? []).map(cardTwapOf),
        } satisfies HlOrdersCard,
      ],
    };
  }

  /**
   * 按 oid / cloid 单查（写管线回读依赖它）：id 本身无歧义，`status` / `marketType` / `coin` 一律不参与——perp / spot 两侧
   * 同一请求体（在途合并只打一次），哪侧认领就是哪侧；都不认领（没有这笔单，或在 HIP-3 / outcome 上）→ `found: false`。
   */
  private async lookup(
    input: HlOrdersInput,
    lookupId: number | Cloid,
    context: HlReadContext,
  ): Promise<HlToolBody<HlOrdersOutput>> {
    const [perp, spot, spotMarkets] = await Promise.all([
      this.readers.perpOrderStatus(context.owner, lookupId),
      this.readers.spotOrderStatus(context.owner, lookupId),
      this.readers.spotMarkets(),
    ]);
    const rows = [
      ...(perp === null ? [] : [perpOrderRow(perp.order, perp)]),
      ...(spot === null
        ? []
        : [spotOrderRow(spot.order, spot, spotSymbolsOf(spotMarkets)(spot.order.coin))]),
    ];
    return {
      status: "lookup",
      marketType: null,
      orders: rows,
      twaps: null,
      lookup: { oid: input.oid ?? null, cloid: input.cloid ?? null, found: rows.length > 0 },
      cards: [
        {
          kind: "hl.orders",
          network: context.network,
          status: "lookup",
          orders: rows.map(cardOrderOf),
          totalOrders: rows.length,
          twaps: [],
        } satisfies HlOrdersCard,
      ],
    };
  }

  /**
   * 复盘：窗口 `[now − days, now]` 内的成交（`userFillsByTime` 续页）+ TWAP 子单成交（`userTwapSliceFills`，HL 不把它并进
   * userFillsByTime）+ perp 资金费（`userFunding`）。perp 按 App 同一份公式聚合（USD）；spot 按 pair 聚合（quote 计价、手续费分币种）。
   */
  async tradeHistory(
    input: HlTradeHistoryInput,
    context: HlReadContext,
  ): Promise<HlToolBody<HlTradeHistoryOutput>> {
    const scope = await this.scopeOf(input.marketType, input.coin);
    const symbolsOf = spotSymbolsOf(scope.spotMarkets);
    const owner = context.owner;
    const end = this.now();
    const start = end - input.days * DAY_MS;
    const inWindow = (time: number) => time >= start && time <= end;
    const [perpFills, perpSlices, fundings, spotFills, spotSlices] = await Promise.all([
      scope.perp === null ? [] : this.readers.mainDexFills(owner, start, end),
      scope.perp === null ? [] : this.readers.perpTwapSliceFills(owner),
      scope.perp === null ? [] : this.readers.mainDexFunding(owner, start, end),
      scope.spot === null ? [] : this.readers.spotFills(owner, start, end),
      scope.spot === null ? [] : this.readers.spotTwapSliceFills(owner),
    ]);
    const perpScoped = (coin: string) => inScope({ marketType: "perp", coin }, scope);
    const spotScoped = (coin: string) => inScope({ marketType: "spot", coin }, scope);

    // perp：普通成交 + 窗口内的 TWAP 子单（按 tid 去重），记下哪些 tid 来自哪个 TWAP。
    const perpTwapOf = new Map<number, number>();
    const perpByTid = new Map(perpFills.filter((f) => perpScoped(f.coin)).map((f) => [f.tid, f]));
    for (const { twapId, fill } of perpSlices) {
      if (!inWindow(fill.timestamp) || !perpScoped(fill.coin)) continue;
      perpByTid.set(fill.tid, fill);
      perpTwapOf.set(fill.tid, twapId);
    }
    const perpAll = [...perpByTid.values()];
    const perpFundings = fundings.filter((row) => perpScoped(row.coin));
    const perpSummary = summarizeTradesByCoin(perpAll, perpFundings);
    const perpTotals = totalTradeSummary(perpSummary);

    // spot：同理。
    const spotByTid = new Map<number, SpotFillLike>(
      spotFills.filter((f) => spotScoped(f.coin)).map((f) => [f.tid, spotFillOf(f)]),
    );
    for (const slice of spotSlices) {
      if (!inWindow(slice.timestamp) || !spotScoped(slice.coin)) continue;
      spotByTid.set(slice.tid, spotSliceFillOf(slice));
    }
    const spotAll = [...spotByTid.values()];
    const spotSummary = summarizeSpotTradesByCoin(spotAll);

    const perpTwapFills = countByCoin(perpAll.filter((fill) => perpTwapOf.has(fill.tid)));
    const spotTwapFills = countByCoin(spotAll.filter((fill) => fill.twapId !== null));
    const perpRows = perpSummary.map((row) => ({
      coin: row.coin,
      buys: row.buyCount,
      sells: row.sellCount,
      fills: row.fillCount,
      volumeUsd: toUsd(row.volume),
      realizedPnlUsd: toUsd(row.realizedPnl),
      feesUsd: toUsd(row.fees),
      fundingUsd: toUsd(row.funding),
      netPnlUsd: toUsd(row.netPnl),
      twapFills: perpTwapFills.get(row.coin) ?? 0,
    }));
    const spotRows = spotSummary.map((row) => ({
      coin: row.coin,
      ...symbolsOf(row.coin),
      buys: row.buyCount,
      sells: row.sellCount,
      fills: row.fillCount,
      boughtSize: hlDecimal(row.boughtSize),
      soldSize: hlDecimal(row.soldSize),
      boughtNotional: toUsd(row.boughtNotional),
      soldNotional: toUsd(row.soldNotional),
      volume: toUsd(row.volume),
      fees: row.fees.map((fee) => ({ asset: fee.token, amount: hlDecimal(fee.amount) })),
      twapFills: spotTwapFills.get(row.coin) ?? 0,
    }));
    const perpTotalsRow =
      scope.perp === null
        ? null
        : {
            fills: perpTotals.fillCount,
            volumeUsd: toUsd(perpTotals.volume),
            realizedPnlUsd: toUsd(perpTotals.realizedPnl),
            feesUsd: toUsd(perpTotals.fees),
            fundingUsd: toUsd(perpTotals.funding),
            netPnlUsd: toUsd(perpTotals.netPnl),
          };

    let fills: HlFillRow[] | null = null;
    let truncated: { shown: number; total: number } | undefined;
    if (input.detail === "fills") {
      const all = [
        ...perpAll.map((fill) => perpFillRow(fill, perpTwapOf.get(fill.tid) ?? null)),
        ...spotAll.map((fill) => spotFillRow(fill, symbolsOf(fill.coin))),
      ].sort((a, b) => (a.time === b.time ? b.tid - a.tid : a.time < b.time ? 1 : -1));
      fills = all.slice(0, input.limit);
      if (fills.length < all.length) truncated = { shown: fills.length, total: all.length };
    }
    return {
      ...(truncated === undefined ? {} : { truncated }),
      from: new Date(start).toISOString(),
      to: new Date(end).toISOString(),
      marketType: input.marketType ?? null,
      perp: perpRows,
      perpTotals: perpTotalsRow,
      spot: spotRows,
      fills,
      note: TRADE_HISTORY_NOTE,
      cards: [
        {
          kind: "hl.fills",
          network: context.network,
          days: input.days,
          perp: perpRows.slice(0, HL_FILLS_CARD_MAX).map((row) => ({
            coin: row.coin,
            fills: row.fills,
            volumeUsd: row.volumeUsd,
            netPnlUsd: row.netPnlUsd,
          })),
          spot: spotRows.slice(0, HL_FILLS_CARD_MAX).map((row) => ({
            coin: row.coin,
            ...cardSymbols(row),
            fills: row.fills,
            volume: row.volume,
          })),
          perpNetPnlUsd: perpTotalsRow?.netPnlUsd ?? null,
        } satisfies HlFillsCard,
      ],
    };
  }
}

type SpotMarkets = ReadonlyArray<SpotMarketSnapshot>;

/** 市场范围里「这一侧全部」的哨兵（HL coin 不会是 `*`）。 */
const ALL = "*";

const TRADE_HISTORY_NOTE =
  "Hyperliquid keeps only the 10000 most recent fills and the 2000 most recent TWAP slice fills per account; older ones in the window are not included.";

/** 每个 coin 的条数。 */
function countByCoin(rows: ReadonlyArray<{ readonly coin: string }>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.coin, (counts.get(row.coin) ?? 0) + 1);
  return counts;
}

function inScope(
  row: { readonly marketType: HlMarketType; readonly coin: string },
  scope: { readonly perp: string | null; readonly spot: string | null },
): boolean {
  const wanted = row.marketType === "perp" ? scope.perp : scope.spot;
  return wanted === ALL || wanted === row.coin;
}

/** spot universe name → base / quote token 名（(b) 级，外壳清洗）；拓扑里找不到 → null（退回只显示 coin）。 */
function spotSymbolsOf(markets: SpotMarkets): (coin: string) => MarketSymbols {
  const byCoin = new Map(markets.map((market) => [market.wsCoin, market]));
  return (coin) => {
    const market = byCoin.get(coin);
    return market === undefined ? NO_SYMBOLS : { base: market.base, quote: market.quote };
  };
}
