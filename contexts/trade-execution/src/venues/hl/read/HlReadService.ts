import type BigNumber from "bignumber.js";

import {
  buildConnectorReadOutput,
  ConnectorToolError,
  hlDecimal,
  ratioToPct,
  toConnectorToolFailure,
  toPct,
  toUsd,
  type CommonToolErrorCode,
  type TaintSource,
  type ToolNetwork,
} from "@sigla/agent-tooling";
import {
  projectPerpsBbo,
  projectPerpsSpread,
  summarizeMarketFundingRates,
  summarizeTradesByCoin,
  tickerFromAssetCtx,
  totalTradeSummary,
  type L2BookSnapshot,
  type TradeCapacity,
} from "@sigla/perps/server";
import {
  marginRatioFromAccountModeSummary,
  tradingEquityFromAccountModeSummary,
} from "@sigla/portfolio/server";
import { normalizeAddress, type Address } from "@sigla/shared-kernel/server";
import {
  projectSpotBbo,
  projectSpotSpread,
  spotBalanceUsdcValue,
  type SpotL2BookSnapshot,
} from "@sigla/spot/server";

import { HL_ACCOUNT_CONTRACT, type HlAccountOutput } from "../tools/hlAccount";
import { HL_CANDLES_CONTRACT, type HlCandlesInput } from "../tools/hlCandles";
import type { HlAccountCard, HlMarketCard, HlMarketsCard, HlTradersCard } from "../tools/hlCards";
import {
  HL_LEADERBOARD_CONTRACT,
  type HlLeaderboardInput,
  type HlLeaderboardOutput,
} from "../tools/hlLeaderboard";
import {
  HL_MARKET_CONTRACT,
  HL_MARKETS_CONTRACT,
  type HlMarketInput,
  type HlMarketOutput,
  type HlMarketsInput,
  type HlMarketsOutput,
  type HlPerpMarketRow,
  type HlSpotMarketRow,
} from "../tools/hlMarkets";
import { HL_ORDERS_CONTRACT, type HlOrdersInput } from "../tools/hlOrders";
import { HL_PERFORMANCE_CONTRACT, type HlPerformanceInput } from "../tools/hlPerformance";
import type { HlReadToolName } from "../tools/hlToolNames";
import { HL_TRADE_HISTORY_CONTRACT, type HlTradeHistoryInput } from "../tools/hlTradeHistory";
import { HL_TRADER_CONTRACT, type HlTraderInput, type HlTraderOutput } from "../tools/hlTrader";
import { HlActivityReads } from "./hlActivityReads";
import type { HlLeaderboardReader } from "./hlLeaderboardReads";
import {
  cardMarketOf,
  fundingWindow,
  isPricedSpotMarket,
  perpMarketRow,
  rankPerpTickers,
  rankSpotMarkets,
  resolveSpotMarket,
  spotMarketRow,
  type PricedSpotMarket,
} from "./hlMarketMappers";
import { positionRow, resolveCoin } from "./hlPerpMappers";
import type { HlReaders } from "./hlReaders";
import { alignDown, DAY_MS, MINUTE_MS } from "./hlTime";
import { HlTrendReads } from "./hlTrendReads";
import { ownerAccountModeSummary } from "./ownerAccount";

// HL venue 读 tool 的用例层（ADR-0221 §2：执行在 `application/<pack>/`）。只经 perps / spot / portfolio 的 `/server` 门读与
// 公式；本层零金融算术，只挑字段、落精度（`toolNumbers`）。出口一律过外壳构建器（ADR-0219 §3 / ADR-0220 §3）：外壳、
// 字段级信任清洗与污染位都在那里算，这里只交 body。失败作为 `{ error, message }` 结果回给模型（ADR-0219 §5）。

/** HL `userFills` 单次至多回这么多笔。 */
const RECENT_FILLS_CAP = 2000;

const CONNECTOR = "hl";
const CONNECTOR_LABEL = "Hyperliquid";

/** 一次调用的身份与网络：账户类 tool 只读所有者自己的 master 地址；网络由 Worker 按委托 / 部署解析，不是模型入参。 */
export interface HlReadContext {
  readonly owner: Address;
  readonly network: ToolNetwork;
}

export interface HlReadResult {
  /** 给模型的结果（成功 = 外壳 + body；失败 = `{ error, message }`）。 */
  readonly output: unknown;
  /** 结果带进了 untrusted 包装内容时的来源（ADR-0220 §2、ADR-0292 §1，`venue_text`）：Worker 据此并入 Run 的污染来源；否则空。 */
  readonly taintSources: readonly TaintSource[];
  readonly errorCode: string | null;
}

export interface HlReadServiceOptions {
  readonly now?: () => number;
  /** 测试钉 nonce 用；缺省由外壳构建器每次调用现生成（ADR-0220 §3：nonce 归构建器，不归 tool）。 */
  readonly nonce?: () => string;
  /** Leaderboard 读端口（SIGLA-2109）：bots 经 server RPC；缺省 = 本次装配没有榜单读能力（tool 回结构化失败）。 */
  readonly leaderboard?: HlLeaderboardReader;
}

const CONTRACTS = {
  hl__get_account: HL_ACCOUNT_CONTRACT,
  hl__get_markets: HL_MARKETS_CONTRACT,
  hl__get_market: HL_MARKET_CONTRACT,
  hl__get_orders: HL_ORDERS_CONTRACT,
  hl__get_trade_history: HL_TRADE_HISTORY_CONTRACT,
  hl__get_candles: HL_CANDLES_CONTRACT,
  hl__get_portfolio_performance: HL_PERFORMANCE_CONTRACT,
  hl__get_trader: HL_TRADER_CONTRACT,
  hl__get_leaderboard: HL_LEADERBOARD_CONTRACT,
} as const satisfies Record<HlReadToolName, unknown>;

/** tool 交的 body：外壳三件由 `run` 盖；`truncated` 归 body（只有用例知道截没截）。 */
export type HlToolBody<T> = Omit<T, "asOf" | "connector" | "connection" | "network">;

export class HlReadService {
  private readonly readers: HlReaders;
  private readonly now: () => number;
  private readonly nonce: (() => string) | undefined;
  private readonly leaderboard: HlLeaderboardReader | undefined;
  private readonly activity: HlActivityReads;
  private readonly trends: HlTrendReads;

  constructor(readers: HlReaders, options: HlReadServiceOptions = {}) {
    this.readers = readers;
    this.now = options.now ?? Date.now;
    this.nonce = options.nonce;
    this.leaderboard = options.leaderboard;
    this.activity = new HlActivityReads(readers, this.now);
    this.trends = new HlTrendReads(readers, this.now);
  }

  async run(
    tool: HlReadToolName,
    rawInput: unknown,
    context: HlReadContext,
  ): Promise<HlReadResult> {
    const contract = CONTRACTS[tool];
    try {
      const parsed = contract.input.safeParse(rawInput ?? {});
      if (!parsed.success) {
        throw new ConnectorToolError<CommonToolErrorCode>(
          "invalid_input",
          parsed.error.issues[0]?.message ?? "bad input",
        );
      }
      const body = await this.dispatch(tool, parsed.data, context);
      const { output, taintSources } = buildConnectorReadOutput(contract.output, {
        envelope: {
          asOf: new Date(this.now()).toISOString(),
          connector: CONNECTOR,
          network: context.network,
        },
        body,
        origin: { kind: "venue_text", ref: tool },
        ...(this.nonce === undefined ? {} : { nonce: this.nonce() }),
      });
      return { output, taintSources, errorCode: null };
    } catch (error) {
      const failure = toConnectorToolFailure(error, CONNECTOR_LABEL);
      return { output: failure, taintSources: [], errorCode: failure.error };
    }
  }

  private dispatch(tool: HlReadToolName, input: unknown, context: HlReadContext) {
    switch (tool) {
      case "hl__get_account":
        return this.account(context);
      case "hl__get_markets":
        return this.markets(input as HlMarketsInput, context);
      case "hl__get_market":
        return this.market(input as HlMarketInput, context);
      case "hl__get_orders":
        return this.activity.orders(input as HlOrdersInput, context);
      case "hl__get_trade_history":
        return this.activity.tradeHistory(input as HlTradeHistoryInput, context);
      case "hl__get_candles":
        return this.trends.candles(input as HlCandlesInput, context);
      case "hl__get_portfolio_performance":
        return this.trends.performance(input as HlPerformanceInput, context);
      case "hl__get_trader":
        return this.trader(input as HlTraderInput, context);
      case "hl__get_leaderboard":
        return this.leaderboardTraders(input as HlLeaderboardInput, context);
    }
  }

  /**
   * 任意地址的公开交易表现（SIGLA-2090）：持仓 + 区间盈亏 + 近期 perp 成交汇总，三者各自复用本人账户类 tool 的同一条读路径，只把
   * 读的地址换成入参。网络仍取 context（bot 的委托网络）；全程只经读端口。
   */
  private async trader(
    input: HlTraderInput,
    context: HlReadContext,
  ): Promise<HlToolBody<HlTraderOutput>> {
    const subject = normalizeAddress(input.address as Address);
    const [account, ctxs, performance, recentFills] = await Promise.all([
      this.readers.mainDexAccount(subject),
      this.readers.assetCtxs(),
      this.trends.performance({ range: input.range }, context, subject),
      this.readers.mainDexRecentFills(subject),
    ]);
    const end = this.now();
    const start = end - input.days * DAY_MS;
    const inWindow = recentFills.filter((fill) => fill.timestamp >= start && fill.timestamp <= end);
    const oldest = recentFills.reduce<number | null>(
      (min, fill) => (min === null || fill.timestamp < min ? fill.timestamp : min),
      null,
    );
    // HL 至多回 2000 笔：满 2000 且最老一笔晚于窗口起点 = 窗口没盖满
    const partial = recentFills.length >= RECENT_FILLS_CAP && oldest !== null && oldest > start;
    const rows = summarizeTradesByCoin(inWindow, []);
    const totals = totalTradeSummary(rows);
    return {
      address: subject,
      positions: account.summary.positions
        .filter((position) => !position.isFlat)
        .map((position) => positionRow(position, ctxs.get(position.coin)?.markPx)),
      performance: {
        range: performance.range,
        accountValueUsd: performance.accountValueUsd,
        pnlUsd: performance.pnlUsd,
        pnlChangePct: performance.pnlChangePct,
        maxDrawdownPct: performance.maxDrawdownPct,
        volumeUsd: performance.volumeUsd,
      },
      trades: {
        days: input.days,
        fills: totals.fillCount,
        partial,
        coversFrom: partial && oldest !== null ? new Date(oldest).toISOString() : null,
        volumeUsd: toUsd(totals.volume),
        realizedPnlUsd: toUsd(totals.realizedPnl),
        feesUsd: toUsd(totals.fees),
        perp: rows.map((row) => ({
          coin: row.coin,
          buys: row.buyCount,
          sells: row.sellCount,
          fills: row.fillCount,
          volumeUsd: toUsd(row.volume),
          realizedPnlUsd: toUsd(row.realizedPnl),
          feesUsd: toUsd(row.fees),
        })),
      },
      cards: [],
    };
  }

  /**
   * 公开 Leaderboard（SIGLA-2109）：server 已按窗口 / 指标排好序并叠过身份，本层只映射成模型行与 `hl.traders` 卡。
   * 不读 HL、不碰所有者账户；上游失败不伪造空榜。
   */
  private async leaderboardTraders(
    input: HlLeaderboardInput,
    context: HlReadContext,
  ): Promise<HlToolBody<HlLeaderboardOutput>> {
    if (this.leaderboard === undefined) {
      throw new ConnectorToolError<CommonToolErrorCode>(
        "connector_unavailable",
        "the Hyperliquid leaderboard is not available",
      );
    }
    const entries = await this.leaderboard.read({
      network: context.network,
      window: input.window,
      metric: input.metric,
      limit: input.limit,
    });
    if (entries === null) {
      throw new ConnectorToolError<CommonToolErrorCode>(
        "connector_unavailable",
        "the Hyperliquid leaderboard is unavailable",
      );
    }
    const rowOf = (entry: (typeof entries)[number], index: number) => ({
      rank: index + 1,
      address: entry.address,
      leaderboardName: entry.leaderboardName,
      pnlUsd: entry.pnl,
      roiPct: entry.roi,
      volumeUsd: entry.volume,
      accountValueUsd: entry.accountValue,
    });
    return {
      window: input.window,
      metric: input.metric,
      rows: entries.map((entry, index) => ({
        ...rowOf(entry, index),
        user:
          entry.user === null
            ? null
            : {
                userId: entry.user.userId,
                username: entry.user.username,
                displayName: entry.user.displayName,
              },
      })),
      cards: [
        {
          kind: "hl.traders",
          network: context.network,
          window: input.window,
          metric: input.metric,
          rows: entries.map((entry, index) => ({
            ...rowOf(entry, index),
            user: entry.user,
          })),
        } satisfies HlTradersCard,
      ],
    };
  }

  /**
   * 账户 = perps（clearinghouseState）+ spot（spotClearinghouseState + spot 估值）+ portfolio（账户模式汇总），拼装方式与壳的
   * `accountModeSummaryProjection` 同一条路径（outcome 持仓与 PM 借贷供给不在 MVP 范围）。
   */
  private async account(context: HlReadContext): Promise<HlToolBody<HlAccountOutput>> {
    const [mode, account, spotFields, valuation, ctxs] = await Promise.all([
      this.readers.accountMode(context.owner),
      this.readers.mainDexAccount(context.owner),
      this.readers.spotAccount(context.owner),
      this.readers.spotValuation(),
      this.readers.assetCtxs(),
    ]);
    const { spot, summary } = ownerAccountModeSummary({ mode, account, spotFields, valuation });
    const equity = tradingEquityFromAccountModeSummary(summary);
    const marginRatio = marginRatioFromAccountModeSummary(summary);
    const positions = account.summary.positions
      .filter((position) => !position.isFlat)
      .map((position) => positionRow(position, ctxs.get(position.coin)?.markPx));
    const equityUsd = equity === undefined ? null : toUsd(equity);
    const unrealizedPnlUsd =
      summary.unrealizedPnlUsdc === undefined ? null : toUsd(summary.unrealizedPnlUsdc);
    // 统一账户（unified / portfolio margin）余额在 spot 侧，可提额口径随模式切换（与提现页同一 getter）。
    const withdrawableUsd = toUsd(
      account.summary.maxWithdrawableForMode(summary.kind !== "manual"),
    );
    return {
      address: context.owner,
      accountMode: mode,
      equityUsd,
      marginRatioPct: marginRatio === undefined ? null : ratioToPct(marginRatio),
      withdrawableUsd,
      marginUsedUsd: toUsd(account.summary.totalMarginUsed),
      unrealizedPnlUsd,
      positions,
      spotBalances: spot.balances.map((balance) => {
        const value = spotBalanceUsdcValue(balance, valuation);
        return {
          coin: balance.coin,
          token: balance.token,
          total: hlDecimal(balance.total),
          hold: hlDecimal(balance.hold),
          valueUsd: value === undefined ? null : toUsd(value),
        };
      }),
      cards: [
        {
          kind: "hl.account",
          network: context.network,
          equityUsd,
          unrealizedPnlUsd,
          withdrawableUsd,
          positions: positions.map((row) => ({
            coin: row.coin,
            side: row.side,
            size: row.size,
            unrealizedPnlUsd: row.unrealizedPnlUsd,
            roePct: row.roePct,
          })),
          // 服务端产出的卡必须是壳认得的零依赖线上形状（`.` 门解码器读它）。
        } satisfies HlAccountCard,
      ],
    };
  }

  /** 多市场行情：perp 读 `metaAndAssetCtxs`，spot 读 `spotMetaAndAssetCtxs`（按 ctx.coin 配对）；指定 coin 或按 `sortBy` 取 top-N。 */
  private async markets(
    input: HlMarketsInput,
    context: HlReadContext,
  ): Promise<HlToolBody<HlMarketsOutput>> {
    const unknownCoins: string[] = [];
    let rows: Array<HlPerpMarketRow | HlSpotMarketRow>;
    if (input.marketType === "perp") {
      const ctxs = await this.readers.assetCtxs();
      const tickers = [...ctxs].map(([coin, ctx]) => tickerFromAssetCtx(coin, ctx));
      const selected =
        input.coins === undefined
          ? rankPerpTickers(tickers, input.sortBy).slice(0, input.limit)
          : pickEach(input.coins, unknownCoins, (requested) => {
              const coin = resolveCoin(ctxs, requested);
              return tickers.find((ticker) => ticker.coin === coin);
            });
      rows = selected.map(perpMarketRow);
    } else {
      const { coins, sortBy } = input;
      if (coins === undefined && sortBy === "openInterest") {
        throw new ConnectorToolError<CommonToolErrorCode>(
          "invalid_input",
          "openInterest ranking is perp only; rank spot markets by volume, gainers or losers",
        );
      }
      const markets = await this.readers.spotMarkets();
      const selected =
        coins !== undefined
          ? pickEach(coins, unknownCoins, (requested) => pricedSpot(markets, requested))
          : sortBy === "openInterest"
            ? []
            : rankSpotMarkets(markets.filter(isPricedSpotMarket), sortBy).slice(0, input.limit);
      rows = selected.map(spotMarketRow);
    }
    return {
      marketType: input.marketType,
      sortBy: input.coins === undefined ? input.sortBy : null,
      markets: rows,
      unknownCoins,
      cards: [
        {
          kind: "hl.markets",
          network: context.network,
          marketType: input.marketType,
          markets: rows.map(cardMarketOf),
        } satisfies HlMarketsCard,
      ],
    };
  }

  /**
   * 单市场深读：行情 + full precision 的真实 BBO / 价差 + 可选盘口档位（`nSigFigs` 聚合另读一次，价差不取聚合档）；perp 另带
   * 24h / 7d 资金费统计与所有者在该币上的 `activeAssetData`，spot 两者为 null。
   */
  private async market(
    input: HlMarketInput,
    context: HlReadContext,
  ): Promise<HlToolBody<HlMarketOutput>> {
    const nSigFigs = input.bookDepth?.nSigFigs;
    let row: HlPerpMarketRow | HlSpotMarketRow;
    let fullBook: L2BookSnapshot | SpotL2BookSnapshot | undefined;
    let groupedBook: L2BookSnapshot | SpotL2BookSnapshot | undefined;
    let book: HlMarketOutput["book"];
    let funding: Pick<HlMarketOutput, "funding24h" | "funding7d"> = {
      funding24h: null,
      funding7d: null,
    };
    let you: HlMarketOutput["you"] = null;
    if (input.marketType === "perp") {
      const ctxs = await this.readers.assetCtxs();
      const coin = resolveCoin(ctxs, input.coin);
      if (coin === null) {
        throw new ConnectorToolError<CommonToolErrorCode>(
          "unknown_instrument",
          `${input.coin} is not a Hyperliquid main-dex perp market`,
        );
      }
      // 窗口右沿对齐到整分钟：请求体在一分钟内不变，市场级读才能命中 colo 缓存（缓存键 = 请求体）。
      const end = alignDown(this.now(), MINUTE_MS);
      const [history, full, grouped, capacity] = await Promise.all([
        this.readers.marketFundingHistory(coin, end - 7 * DAY_MS, end),
        this.readers.perpBook(coin),
        nSigFigs === undefined ? undefined : this.readers.perpBook(coin, nSigFigs),
        this.readers.tradeCapacity(context.owner, coin),
      ]);
      row = perpMarketRow(tickerFromAssetCtx(coin, ctxs.get(coin)!));
      [fullBook, groupedBook] = [full, grouped];
      const bbo = full === undefined ? undefined : projectPerpsBbo(full.bids, full.asks);
      const spread = projectPerpsSpread(bbo);
      book = bookOf(bbo?.bid, bbo?.ask, spread);
      funding = {
        funding24h: fundingWindow(
          summarizeMarketFundingRates(history.filter((entry) => entry.time >= end - DAY_MS)),
        ),
        funding7d: fundingWindow(summarizeMarketFundingRates(history)),
      };
      you = youOf(capacity);
    } else {
      const market = pricedSpot(await this.readers.spotMarkets(), input.coin);
      if (market === undefined) {
        throw new ConnectorToolError<CommonToolErrorCode>(
          "unknown_instrument",
          `${input.coin} is not a Hyperliquid spot market; pass BASE/QUOTE or the @id`,
        );
      }
      const [full, grouped] = await Promise.all([
        this.readers.spotBook(market.wsCoin),
        nSigFigs === undefined ? undefined : this.readers.spotBook(market.wsCoin, nSigFigs),
      ]);
      row = spotMarketRow(market);
      [fullBook, groupedBook] = [full, grouped];
      const bbo = full === undefined ? undefined : projectSpotBbo(full.bids, full.asks);
      const spread = projectSpotSpread(bbo);
      book = bookOf(bbo?.bid, bbo?.ask, spread);
    }
    const depthSource = groupedBook ?? fullBook;
    const levels = input.bookDepth?.levels ?? 0;
    const toLevels = (side: ReadonlyArray<{ px: string; sz: string }> | undefined) =>
      (side ?? [])
        .slice(0, levels)
        .map((level) => ({ px: hlDecimal(level.px), sz: hlDecimal(level.sz) }));
    return {
      market: row,
      ...funding,
      book,
      bookDepth:
        input.bookDepth === undefined
          ? null
          : {
              nSigFigs: nSigFigs ?? null,
              bids: toLevels(depthSource?.bids),
              asks: toLevels(depthSource?.asks),
            },
      you,
      cards: [
        {
          kind: "hl.market",
          network: context.network,
          marketType: row.marketType,
          ...cardMarketOf(row),
          fundingHourlyPct: row.marketType === "perp" ? row.fundingHourlyPct : null,
          spreadPct: book?.spreadPct ?? null,
        } satisfies HlMarketCard,
      ],
    };
  }
}

/** 逐个解析请求的市场：解析不出的原样进 `unknown`，重复的只留一次。 */
function pickEach<T>(
  requested: readonly string[],
  unknown: string[],
  resolve: (requested: string) => T | undefined,
): T[] {
  const picked: T[] = [];
  for (const one of requested) {
    const item = resolve(one);
    if (item === undefined) unknown.push(one);
    else if (!picked.includes(item)) picked.push(item);
  }
  return picked;
}

/** 有当帧行情的 spot pair；解析不出或 ctxs 里没有它 → undefined。 */
function pricedSpot(
  markets: Parameters<typeof resolveSpotMarket>[0],
  requested: string,
): PricedSpotMarket | undefined {
  const market = resolveSpotMarket(markets, requested);
  return market !== null && isPricedSpotMarket(market) ? market : undefined;
}

/** full precision 的 BBO + 价差（perps / spot 各自公式算好）→ 出参；任一侧空盘口或价差不可算 → null。 */
function bookOf(
  bid: BigNumber | undefined,
  ask: BigNumber | undefined,
  spread: { readonly spread: BigNumber | null; readonly spreadPct: BigNumber | null },
): HlMarketOutput["book"] {
  if (
    bid === undefined ||
    ask === undefined ||
    spread.spread === null ||
    spread.spreadPct === null
  ) {
    return null;
  }
  return {
    bestBidPx: hlDecimal(bid),
    bestAskPx: hlDecimal(ask),
    spreadPx: hlDecimal(spread.spread),
    spreadPct: toPct(spread.spreadPct),
  };
}

/** HL `activeAssetData` → `you`：数组下标 `[0] = buy`、`[1] = sell`，值为 HL 原值。 */
function youOf(capacity: TradeCapacity): NonNullable<HlMarketOutput["you"]> {
  return {
    leverage: capacity.tradingMode.leverage,
    marginMode: capacity.tradingMode.marginMode,
    maxTradeSzs: {
      buy: hlDecimal(capacity.maxTradeSizeFor("buy")),
      sell: hlDecimal(capacity.maxTradeSizeFor("sell")),
    },
    availableToTrade: {
      buy: hlDecimal(capacity.availableFor("buy")),
      sell: hlDecimal(capacity.availableFor("sell")),
    },
  };
}
