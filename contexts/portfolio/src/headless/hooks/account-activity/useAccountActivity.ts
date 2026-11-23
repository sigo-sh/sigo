import {
  useActiveOutcomeCoin,
  useOutcomeCatalog,
  useOutcomeOpenOrders,
  useOutcomeOrderHistory,
  useOutcomeUserFills,
  useSettledOutcomeMarkets,
  type OutcomePositionMarketKey,
} from "@sigla/outcome";
// 纯函数走 `/server` 门（ADR-0323 §5：`.` 门只出 hook / 类型 / 装配）。
import { outcomePositionMarketKeyOf, resolveActiveOutcomeMarket } from "@sigla/outcome/server";
import {
  useActiveCoin,
  useAllPerpMarkets,
  useFundingHistory,
  useOpenOrders,
  useOrderHistory,
  useUserFills,
  type FundingHistoryScope,
} from "@sigla/perps";
import type { Address, MarketDataDemand, MarketKind } from "@sigla/shared-kernel";
import {
  useActiveSpotMarket,
  useSpotMarkets,
  useSpotOpenOrders,
  useSpotOrderHistory,
  useSpotUserFills,
} from "@sigla/spot";

import {
  indexOutcomeMarketsByCoin,
  indexSpotMarketsByCoin,
  projectFillRows,
  projectFundingRows,
  projectHistoricalOrderRows,
  projectOpenOrderRows,
  unresolvedOutcomeIds,
  withOutcomeFallbackEntries,
  type AccountActivityMarketMaps,
  type AccountFillRow,
  type AccountFundingRow,
  type AccountHistoricalOrderRow,
  type AccountOpenOrderRow,
} from "../../../application/account-activity/accountActivityRows";
import {
  combineAccountHistorySources,
  refetchAllAccountHistorySources,
  refetchFailingAccountHistorySources,
  type AccountHistorySource,
} from "../../../application/account-activity/accountHistorySources";
import type { AccountHistoryRead } from "../../../application/accountHistoryRead";
import { useAccountHistoryTableRead } from "../useAccountHistoryTableRead";
import { usePullRefreshFlight } from "../usePullRefreshFlight";

export type AccountActivitySurfaceKind = MarketKind;

/**
 * 哪几张历史表当前真的要展示。没被要求的表不发请求。
 *
 * 🔒 消费方约定：**只渲染 demand 为 true 的那张表**。demand 关掉时那条 query 是 disabled 的，
 * 于是它的读状态恒为 `loading`（read identity 还在，所以不是 `unavailable`）——渲染一张
 * demand 关着的表会得到一个永不结束的加载态。
 */
export interface AccountActivityDemand {
  readonly orderHistory: boolean;
  readonly tradeHistory: boolean;
  readonly fundingHistory: boolean;
}

export interface AccountActivityOptions {
  /** 屏级需求（ADR-0130）：失焦即撤订阅、停轮询；被 sheet 盖住只停展示通知。 */
  readonly screenDemand: MarketDataDemand;
  readonly surface: AccountActivitySurfaceKind;
  readonly aggregateFills: boolean;
  readonly demand: AccountActivityDemand;
  /** Funding History 读范围：缺省 `recent`（交易页最近一页）；Portfolio View All 传 `all`（SIGLA-1248）。 */
  readonly fundingScope?: FundingHistoryScope;
}

export interface AccountActivityRead {
  readonly activeMarketKey: string | undefined;
  readonly activeAssetKey: string | undefined;
  readonly activeAssetKeys: ReadonlyArray<string> | undefined;
  /**
   * Outcomes 持仓 tab 的 Market「Active」语境键（SIGLA-1452）：只在 outcome 交易页才非 undefined，
   * 格式对齐 `@sigla/outcome` 的 `OutcomePositionMarketKey`（question 按 questionId 合并其名下
   * 所有 slot，standalone 按自身 outcomeId）——与上面跨市场通用的 `activeMarketKey`（`outcome:ID`
   * per-slot 口径，Open Orders / Trade History / Order History 共用）故意不同形状，两套 Active
   * 语义服务不同的 Market 过滤器实现。
   */
  readonly activeOutcomePositionMarketKey: OutcomePositionMarketKey | undefined;
  /**
   * Outcome 交易页「当前市场」的 question 级挂单键集合（`outcome:ID`，覆盖所属 question 名下全部 slot；
   * standalone 只有自身）——与 `activeOutcomePositionMarketKey` 同一口径，供 Open Orders 的 Active 过滤
   * 与持仓合并粒度对齐。非 outcome 面为 undefined。
   */
  readonly activeOutcomeMarketKeys: ReadonlyArray<string> | undefined;
  readonly openOrders: ReadonlyArray<AccountOpenOrderRow>;
  readonly fills: ReadonlyArray<AccountFillRow>;
  readonly historicalOrders: ReadonlyArray<AccountHistoricalOrderRow>;
  readonly fundings: ReadonlyArray<AccountFundingRow>;
  readonly isOpenOrdersLoading: boolean;
  readonly isFillsLoading: boolean;
  readonly isFundingLoading: boolean;
  readonly isOrderHistoryLoading: boolean;
  /**
   * 三张历史表的**逐表**读状态（SIGLA-519 的五态判别联合，行在各自的 read 里）。
   *
   * 与 `usePortfolioActivity` 的同名字段同构，区别只在于这里的来源是跨 Perps / Spot / Outcomes
   * 的：一张表的 `hasSnapshot` 要求它**全部适用来源**都已有成功快照，`isError` 则是任一来源
   * 终态失败。理由与单来源时相同——任一来源缺席都会让投影少发行，只看其中一条会把
   * 「少了一半行」判成「就这么多行」。
   */
  readonly orderHistoryRead: AccountHistoryRead<AccountHistoricalOrderRow>;
  readonly tradeHistoryRead: AccountHistoryRead<AccountFillRow>;
  readonly fundingHistoryRead: AccountHistoryRead<AccountFundingRow>;
  /**
   * 挂单表的读状态（SIGLA-1229，同一个五态判别联合）。权威来源是 perps 挂单 query（REST + WS 写缓存，
   * 失败 / 超时有终态）；spot / outcome 挂单是纯 WS 槽（无 query、不会报错），不进判别——
   * 理由同 `accountHistorySources` 判据 1。行按 coin join 市场，故联表输入与历史表共用。
   */
  readonly openOrdersRead: AccountHistoryRead<AccountOpenOrderRow>;
  /**
   * **用户显式手势**（下拉刷新，SIGLA-642）的整表重取通道，逐表一份、彼此独立。
   *
   * 与各表 read 里的 `retry` 不是一回事：`retry` 只在 error / degraded 出现且只打失败的那条
   * 来源；这里答的是「这张表的行现在是不是最新的」，ready 态也要能问，且行由该表**全部**权威
   * 来源共同投影，故整表刷。🔒 边界在 `refetchAllAccountHistorySources`：只打当前这张表自己的
   * 权威来源（不跨表、不扇出到整个账户活动）。
   *
   * 🔒 单飞与转圈都取「这一发手势有没有落地」（`usePullRefreshFlight`）：它覆盖全部来源
   * （spot / outcome 的历史 hook 只发布 `refetch`、报不出重取标记），也不会被后台轮询
   * 顶亮或顶成 no-op。资金费表**不开**这个通道——它有 WS + 60s 自动通道，不在已裁的 6 处内。
   */
  readonly refreshOrderHistory: () => Promise<unknown>;
  readonly isRefreshingOrderHistory: boolean;
  readonly refreshTradeHistory: () => Promise<unknown>;
  readonly isRefreshingTradeHistory: boolean;
}

export type {
  AccountFillRow,
  AccountFundingRow,
  AccountHistoricalOrderRow,
  AccountOpenOrderRow,
} from "../../../application/account-activity/accountActivityRows";

export function useAccountActivity(
  address: Address | undefined,
  options: AccountActivityOptions,
): AccountActivityRead {
  const activePerpCoin = useActiveCoin();
  const screenDemand = options.screenDemand;
  const activeSpotMarket = useActiveSpotMarket(screenDemand);
  // 全 multiverse（SIGLA-1313）：HIP-3 coin（`xyz:*`）的历史行按 coin join 市场，主 DEX
  // 市场集合查不到会把整行丢掉；三张历史表 + 挂单行投影须看得到全部 DEX 的市场。
  const perpMarketsRead = useAllPerpMarkets();
  const spotMarketsRead = useSpotMarkets(screenDemand);
  // 活动行按 coin 对名称 / slot，不读概率 / mark：只取静态名单，不接 outcome 实时 feed。
  const outcomeUniverseRead = useOutcomeCatalog(screenDemand);
  const { markets: perpMarkets } = perpMarketsRead;
  const { markets: spotMarkets } = spotMarketsRead;
  const { markets: outcomeMarkets } = outcomeUniverseRead;
  const activeOutcomeSlug = useActiveOutcomeCoin();
  const activeOutcomeMarket =
    options.surface === "outcome" && activeOutcomeSlug
      ? resolveActiveOutcomeMarket(activeOutcomeSlug, outcomeMarkets)
      : undefined;

  const perpOpenOrders = useOpenOrders(address, screenDemand);
  const spotOpenOrders = useSpotOpenOrders(address, screenDemand);
  const outcomeOpenOrders = useOutcomeOpenOrders(address, screenDemand);
  const fillsAddress = options.aggregateFills && !options.demand.tradeHistory ? undefined : address;
  const orderHistoryAddress = options.demand.orderHistory ? address : undefined;
  const fundingHistoryAddress = options.demand.fundingHistory ? address : undefined;
  const perpFills = useUserFills(fillsAddress, screenDemand, options.aggregateFills);
  const spotFills = useSpotUserFills(fillsAddress, screenDemand, options.aggregateFills);
  const outcomeFills = useOutcomeUserFills(fillsAddress, screenDemand, options.aggregateFills);
  const perpHistory = useOrderHistory(orderHistoryAddress, screenDemand);
  const fundingHistory = useFundingHistory(
    fundingHistoryAddress,
    screenDemand,
    options.fundingScope,
  );
  const spotHistory = useSpotOrderHistory(orderHistoryAddress);
  const outcomeHistory = useOutcomeOrderHistory(orderHistoryAddress);

  const perpByCoin = new Map(perpMarkets.map((market) => [market.coin, market]));
  const spotByCoin = indexSpotMarketsByCoin(spotMarkets);
  // outcome 市场索引三层：在架 universe（question + standalone）→ 已结算回查（行里出现而 universe
  // 查不到的 outcomeId，SIGLA-1247）→ 兜底占位名（回查失败也不丢行）。
  const universeOutcomeByCoin = indexOutcomeMarketsByCoin(outcomeMarkets);
  const outcomeCoins = [
    ...outcomeOpenOrders.data.map((order) => order.coin),
    ...outcomeFills.data.map((fill) => fill.coin),
    ...outcomeHistory.data.map((order) => order.coin),
  ];
  const settledOutcomes = useSettledOutcomeMarkets(
    // universe 未就绪时不回查：否则在架市场会被当成「已结算」白打一轮请求。
    outcomeUniverseRead.isReady ? unresolvedOutcomeIds(outcomeCoins, universeOutcomeByCoin) : [],
  );
  const resolvedOutcomeByCoin = new Map([
    ...universeOutcomeByCoin,
    ...indexOutcomeMarketsByCoin(settledOutcomes.markets),
  ]);
  const outcomeByCoin =
    outcomeUniverseRead.isReady && !settledOutcomes.isLoading
      ? withOutcomeFallbackEntries(resolvedOutcomeByCoin, outcomeCoins)
      : resolvedOutcomeByCoin;

  const maps: AccountActivityMarketMaps = { perpByCoin, spotByCoin, outcomeByCoin };
  const openOrders = projectOpenOrderRows(
    perpOpenOrders.data ?? [],
    spotOpenOrders,
    outcomeOpenOrders.data,
    maps,
  );
  const fills = projectFillRows(perpFills.data ?? [], spotFills.data, outcomeFills.data, maps);
  const historicalOrders = projectHistoricalOrderRows(
    perpHistory.data ?? [],
    spotHistory.data,
    outcomeHistory.data,
    maps,
  );
  const fundings = projectFundingRows(fundingHistory.data ?? [], perpByCoin);

  const activeMarketKey =
    options.surface === "spot"
      ? activeSpotMarket && `spot:${activeSpotMarket.wsCoin}`
      : options.surface === "outcome"
        ? activeOutcomeMarket && `outcome:${String(activeOutcomeMarket.outcomeMarket.outcomeId)}`
        : activePerpCoin
          ? `perp:${activePerpCoin}`
          : undefined;
  const activePerpSpotMarket = spotMarkets.find((market) => market.name === activePerpCoin);
  const activeAssetKey =
    options.surface === "spot"
      ? activeSpotMarket && `asset:${String(activeSpotMarket.tokenIdx)}`
      : options.surface === "outcome"
        ? activeOutcomeMarket &&
          `asset:${String(activeOutcomeMarket.outcomeMarket.tokenIdFor("yes"))}`
        : activePerpSpotMarket
          ? `asset:${String(activePerpSpotMarket.tokenIdx)}`
          : undefined;
  const activeAssetKeys =
    options.surface === "outcome" && activeOutcomeMarket
      ? ([
          `asset:${String(activeOutcomeMarket.outcomeMarket.tokenIdFor("yes"))}`,
          `asset:${String(activeOutcomeMarket.outcomeMarket.tokenIdFor("no"))}`,
        ] as const)
      : activeAssetKey
        ? [activeAssetKey]
        : undefined;
  // 复用 `@sigla/outcome` 的分组规则（question 按 questionId 合并、standalone 按自身
  // outcomeId），不在本包另起一份同构 ternary——两处分叉会在协议加新 market kind 时悄悄走样
  // 还没有编译期信号（SIGLA-1452 code review）。
  const activeOutcomePositionMarketKey: OutcomePositionMarketKey | undefined =
    options.surface === "outcome" && activeOutcomeMarket
      ? outcomePositionMarketKeyOf(activeOutcomeMarket.browseMarket)
      : undefined;
  const activeOutcomeMarketKeys =
    options.surface === "outcome" && activeOutcomeMarket
      ? activeOutcomeMarket.browseMarket.slots.map((slot) => `outcome:${String(slot.outcomeId)}`)
      : undefined;

  // 三张历史表共同的**联表输入**：历史行按 coin join 市场，join 不上的行被投影整条丢掉，
  // 故市场没到 / 读失败时的零行不是真实空态（`AccountHistoryJoinRead`）。跨 context 的历史
  // 要三份市场都到位——只看 perp 市场会让「现货市场还在路上」被判成「没有现货成交」。
  // 三份市场读用与历史来源同一套形状表达，合成与定向重取因此走同一条规则——
  // 也避免了「按条件塞 undefined 进 Promise 聚合器」那种写法（await-thenable 会拦，
  // 而且 `Promise.allSettled` 收到 undefined 时报的是「已完成」，看着像重取过了）。
  const marketSources: ReadonlyArray<AccountHistorySource> = [
    {
      isAuthoritative: true,
      hasSnapshot: perpMarketsRead.isReady,
      isError: perpMarketsRead.isError,
      refetch: () => perpMarketsRead.refetch(),
    },
    {
      isAuthoritative: true,
      hasSnapshot: spotMarketsRead.isReady,
      isError: spotMarketsRead.isError,
      // `useSpotMarkets().refetch` 是 fire-and-forget（返回 void，等不到结果），
      // 这里只把它接成 thenable 让聚合器有东西可收——不写 `async`：函数体里没有可等的东西，
      // 标成 async 只会让读者以为重取真的被等到了。
      refetch: () => {
        spotMarketsRead.refetch();
        return Promise.resolve();
      },
    },
    {
      isAuthoritative: true,
      hasSnapshot: outcomeUniverseRead.isReady,
      isError: outcomeUniverseRead.isError,
      refetch: () => outcomeUniverseRead.refetch(),
    },
  ];
  const marketsRead = combineAccountHistorySources(marketSources);
  const marketsJoin = {
    isReady: marketsRead.hasSnapshot,
    isError: marketsRead.isError,
    refetch: () => refetchFailingAccountHistorySources(marketSources),
  };
  const openOrdersSources: ReadonlyArray<AccountHistorySource> = [
    {
      isAuthoritative: true,
      hasSnapshot: perpOpenOrders.data !== undefined,
      isError: perpOpenOrders.isError,
      refetch: () => perpOpenOrders.refetch(),
    },
  ];
  const openOrdersRead = useAccountHistoryTableRead({
    identity: address,
    rows: openOrders,
    ...combineAccountHistorySources(openOrdersSources),
    refetch: () => refetchFailingAccountHistorySources(openOrdersSources),
    join: marketsJoin,
  });
  const orderHistorySources: ReadonlyArray<AccountHistorySource> = [
    {
      isAuthoritative: true,
      hasSnapshot: perpHistory.data !== undefined,
      isError: perpHistory.isError,
      refetch: () => perpHistory.refetch(),
    },
    {
      isAuthoritative: true,
      hasSnapshot: spotHistory.hasSnapshot,
      isError: spotHistory.isError,
      refetch: spotHistory.refetch,
    },
    {
      isAuthoritative: true,
      hasSnapshot: outcomeHistory.hasSnapshot,
      isError: outcomeHistory.isError,
      refetch: outcomeHistory.refetch,
    },
  ];
  const orderHistoryRead = useAccountHistoryTableRead({
    identity: address,
    rows: historicalOrders,
    ...combineAccountHistorySources(orderHistorySources),
    refetch: () => refetchFailingAccountHistorySources(orderHistorySources),
    join: marketsJoin,
  });
  // 非聚合模式下 spot / outcome 的成交没有 query 在跑（全靠 WS 写缓存），故它们此时
  // 不是权威来源——见 `accountHistorySources` 文件头那两条判据。
  const areFillQueriesAuthoritative = options.aggregateFills;
  const tradeHistorySources: ReadonlyArray<AccountHistorySource> = [
    {
      isAuthoritative: true,
      hasSnapshot: perpFills.data !== undefined,
      isError: perpFills.isError,
      refetch: () => perpFills.refetch(),
    },
    {
      isAuthoritative: areFillQueriesAuthoritative,
      hasSnapshot: spotFills.hasSnapshot,
      isError: spotFills.isError,
      refetch: spotFills.refetch,
    },
    {
      isAuthoritative: areFillQueriesAuthoritative,
      hasSnapshot: outcomeFills.hasSnapshot,
      isError: outcomeFills.isError,
      refetch: outcomeFills.refetch,
    },
  ];
  const tradeHistoryRead = useAccountHistoryTableRead({
    identity: address,
    rows: fills,
    ...combineAccountHistorySources(tradeHistorySources),
    refetch: () => refetchFailingAccountHistorySources(tradeHistorySources),
    join: marketsJoin,
  });
  // 资金费只有 perps 一个来源，但联表输入仍是三份市场里的 perp 那份。
  const orderHistoryFlight = usePullRefreshFlight(() =>
    refetchAllAccountHistorySources(orderHistorySources),
  );
  const tradeHistoryFlight = usePullRefreshFlight(() =>
    refetchAllAccountHistorySources(tradeHistorySources),
  );
  const fundingHistoryRead = useAccountHistoryTableRead({
    identity: address,
    rows: fundings,
    hasSnapshot: fundingHistory.data !== undefined,
    isError: fundingHistory.isError,
    refetch: () => fundingHistory.refetch(),
    join: {
      isReady: perpMarketsRead.isReady,
      isError: perpMarketsRead.isError,
      refetch: perpMarketsRead.refetch,
    },
  });

  return {
    activeMarketKey,
    activeAssetKey,
    activeAssetKeys,
    activeOutcomePositionMarketKey,
    activeOutcomeMarketKeys,
    openOrders,
    fills,
    historicalOrders,
    fundings,
    isOpenOrdersLoading: perpOpenOrders.isLoading || outcomeOpenOrders.isLoading,
    isFillsLoading: perpFills.isLoading || spotFills.isLoading || outcomeFills.isLoading,
    isFundingLoading: fundingHistory.isLoading,
    isOrderHistoryLoading:
      perpHistory.isLoading || spotHistory.isLoading || outcomeHistory.isLoading,
    orderHistoryRead,
    tradeHistoryRead,
    fundingHistoryRead,
    openOrdersRead,
    refreshOrderHistory: orderHistoryFlight.refresh,
    isRefreshingOrderHistory: orderHistoryFlight.isRefreshing,
    refreshTradeHistory: tradeHistoryFlight.refresh,
    isRefreshingTradeHistory: tradeHistoryFlight.isRefreshing,
  };
}
