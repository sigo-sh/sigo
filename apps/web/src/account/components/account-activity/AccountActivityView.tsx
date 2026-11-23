/**
 * AccountActivityView — 共享账户活动表（交易页底部 / Portfolio / 只读的第三方地址视图共用）。
 *
 * 表不认识宿主，也不认识「当前登录的是谁」：
 * - 被观察地址、行数据（`AccountActivityData`）、视图状态由调用方注入；
 * - `config` 决定模式（interactive / readOnly）、tab 集合与顺序、每 tab 右侧控件。
 *
 * 当前账户（可写）的装配见 `OwnAccountActivityView`。账户活动语义与跨市场编排由
 * @sigla/portfolio 发布，本组件只做筛选投影接线、控件与本地化渲染。
 */
import type { JSX, ReactNode } from "react";

import { useOutcomePositions } from "@sigla/outcome";
import { useAllPerpMarkets } from "@sigla/perps";
import {
  accountActivityMarketOptions,
  DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
  filterAccountActivityRows,
  hasActiveAccountActivityFilters,
  projectAccountTwap,
} from "@sigla/portfolio/shell";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  IDLE_MARKET_DATA_DEMAND,
  type Address,
} from "@sigla/shared-kernel";
import { useSpotMarkets, useSpotTokenDirectory, useSpotValuationPx } from "@sigla/spot";
import { useIsMobile } from "@sigla/uikit/hooks/use-mobile";

import { ForeignAccountScope } from "../../balance-privacy/ForeignAccountScope";
import {
  controlsFor,
  effectiveAccountActivityPreferences,
  historyRowLimitOf,
  offersActiveMarket,
  type AccountActivityConfig,
} from "./accountActivityConfig";
import { AccountActivityControls } from "./AccountActivityControls";
import type { AccountActivityData } from "./accountActivityData";
import {
  accountActivityTableSorting,
  type AccountActivityTableSorting,
} from "./accountActivitySorting";
import { projectAccountActivityTables } from "./accountActivityTableProjections";
import {
  AccountFundingHistoryTable,
  AccountOpenOrdersView,
  AccountOrderHistoryTable,
  AccountTradeHistoryTable,
} from "./AccountActivityTables";
import { ChaseView } from "./history/ChaseView";
import { buildTwapActivityRows } from "./history/twap/twapActivityRows";
import { TwapView } from "./history/TwapView";
import { OwnBalancesTab, OwnPositionsTab } from "./OwnAccountActivityTabs";
import {
  AccountActivityPanel,
  type AccountActivityExtraTab,
  type AccountActivityPanelTab,
} from "./panel/AccountActivityPanel";
import { AccountActivityFilteredEmpty } from "./panel/AccountActivityWindow";
import {
  isFilteredEmpty,
  type AccountActivityWindowModel,
} from "./panel/accountActivityWindowModel";
import { AccountHistoryFooter } from "./panel/AccountHistoryFooter";
import { OutcomesView } from "./panel/outcome-positions/OutcomesView";
import { isActivityTabValue, type ActivityTabValue } from "./panel/useAccountActivityTab";
import { projectActivityPositions } from "./positions/activityPositions";
import { ReadOnlyPositionsView } from "./positions/PositionsView";
import { BalancesView } from "./spot/BalancesView";
import { selectVisibleSpotBalances } from "./spot/balanceVisibility";
import { projectPerpUsdcBalance } from "./spot/perpUsdcBalance";
import type {
  AccountActivitySessionSortTable,
  AccountActivityViewState,
} from "./useAccountActivityViewState";

/** 排序存进两壳共用偏好契约（持久化）的表。 */
type PersistedSortTable =
  "balances" | "positions" | "openOrders" | "tradeHistory" | "fundingHistory" | "orderHistory";

const NO_EXTRA_TABS: ReadonlyArray<AccountActivityExtraTab> = [];

export interface AccountActivityViewProps {
  /** 被观察地址（调用方注入）；interactive 模式下须为当前签名账户。 */
  readonly address: Address | undefined;
  /** 行数据（调用方注入）：表不按地址自己拉数。 */
  readonly data: AccountActivityData;
  /** 视图状态（`useAccountActivityViewState`）：宿主持有，取数 demand 要读它。 */
  readonly state: AccountActivityViewState;
  readonly config: AccountActivityConfig;
  /** 宿主追加在标准 tab 之后的额外 tab（Portfolio：Interest / Deposits & Withdrawals）；选中写同一个 tab 偏好 key。 */
  readonly extraTabs?: ReadonlyArray<AccountActivityExtraTab>;
}

export function AccountActivityView({
  address,
  data,
  state,
  config,
  extraTabs = NO_EXTRA_TABS,
}: AccountActivityViewProps): JSX.Element {
  const isMobile = useIsMobile();
  const readOnly = config.mode === "readOnly";
  const { activeTab, selectTab, updateTable, clearFilters } = state;
  // 只有挂了控件的筛选轴生效：别的宿主写进同一份偏好的筛选不能在这里隐形收窄行。
  const preferences = effectiveAccountActivityPreferences(
    state.preferences,
    config,
    DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
  );
  const { activity } = data;
  // tab 计数要用持仓行（SIGLA-1452），宿主就近取数传给 OutcomesView，避免它自取造成双订阅；
  // 只读宿主（vault 等）的 config 类型上就排不进 Outcomes tab——demand 也要跟着关掉（不是只掐
  // address），否则 useOutcomeUniverse 的 WS/轮询不认 address，照样在 vault / 其他只读页悄悄订上
  // outcome 市场数据（code review 发现）。
  const hasOutcomesTab = config.tabs.some((entry) => entry.tab === "outcomes");
  // 可见行只在这里算一遍（内核读模型按 Side / Market 过滤，Market 先做无活跃语境自愈），badge 计数与
  // OutcomesView 实际渲染的行共用同一个数组（镜像 Positions/Orders 等表早就有的 `visiblePositions`
  // 口径；两处分别算容易在未来加筛选轴时悄悄走样，SIGLA-1452 code review）。
  const outcomesPreferences = preferences.tables.outcomes;
  const outcomePositions = useOutcomePositions(
    hasOutcomesTab ? address : undefined,
    hasOutcomesTab ? ACTIVE_MARKET_DATA_DEMAND : IDLE_MARKET_DATA_DEMAND,
    {
      side: outcomesPreferences.side,
      market: outcomesPreferences.market,
      activeMarketKey: activity.activeOutcomePositionMarketKey,
    },
  );
  const visibleOutcomeRows = outcomePositions.visiblePositions;
  const spotTokens = useSpotTokenDirectory(ACTIVE_MARKET_DATA_DEMAND);
  // 估值价（直报价优先，否则经 quote 一跳折算，SIGLA-1249）。
  const spotMarkPx = useSpotValuationPx(ACTIVE_MARKET_DATA_DEMAND);
  // 全 multiverse（SIGLA-1313）：TWAP 母单可能挂在 HIP-3 DEX，主 DEX 市场集合会把它 join 丢掉。
  const { markets } = useAllPerpMarkets();
  const { markets: spotMarkets } = useSpotMarkets(ACTIVE_MARKET_DATA_DEMAND);
  const byCoin = new Map(markets.map((market) => [market.coin, market]));

  // 表头排序：有效排序 = 用户选的 ?? 表默认，点列头升 ↔ 降两态（官方）。
  const persistedSorting = (table: PersistedSortTable): AccountActivityTableSorting =>
    accountActivityTableSorting(table, preferences.tables[table].ordering, (ordering) =>
      updateTable(table, { ordering }),
    );
  const sessionSorting = (table: AccountActivitySessionSortTable): AccountActivityTableSorting =>
    accountActivityTableSorting(table, state.sessionOrderings[table], (ordering) =>
      state.setSessionOrdering(table, ordering),
    );

  const { historyPageSize } = config;
  const tables = projectAccountActivityTables(activity, preferences, {
    historyRowLimit: historyRowLimitOf(config),
    clearFilters,
  });
  // 历史表底部链接（View All / Export）：交易页 / Portfolio 给，vault 等只读宿主不给。
  const { historyFooter } = config;
  const twapProjection = projectAccountTwap(
    buildTwapActivityRows(data.twap, { perpByCoin: byCoin, spotMarkets }),
    preferences.tables.twap,
    activity.activeMarketKey,
  );

  // 表格、徽标与 Close All 共用同一份可见持仓，避免过滤态平掉视图外仓位（SIGLA-352）。
  const {
    rows: positionRows,
    visible: visiblePositions,
    filteredCoin: positionsFilteredCoin,
  } = projectActivityPositions(
    data.positions.rows,
    preferences.tables.positions,
    activity.activeMarketKey,
  );
  // 有仓位但全被 Side / Market 筛掉：与历史表同一套「筛完零命中」反馈（只清 Positions 的筛选）；
  // 本来就没有仓位仍是表自己的「No open positions」。
  const positionsWindow: AccountActivityWindowModel = {
    matchingCount: visiblePositions.length,
    totalCount: positionRows.length,
    hasActiveFilters: hasActiveAccountActivityFilters(preferences, "positions"),
    onClearFilters: () => clearFilters("positions"),
  };
  const positionsFilteredEmpty = isFilteredEmpty(positionsWindow) ? (
    <AccountActivityFilteredEmpty model={positionsWindow} testId="positions-filtered-empty" />
  ) : undefined;

  const balancePreferences = preferences.tables.balances;
  const balanceRows = data.spotBalances.map((balance) => ({
    type: "spot" as const,
    side: "buy" as const,
    marketKey: `asset:${String(balance.token)}`,
    marketLabel: balance.displayName,
    marketFilterLabel: balance.displayName,
    balance,
  }));
  const visibleBalanceRows = filterAccountActivityRows(balanceRows, {
    market: balancePreferences.asset,
    activeMarketKey: activity.activeAssetKey,
    activeMarketKeys: activity.activeAssetKeys,
  });
  const visibleBalances = selectVisibleSpotBalances(
    {
      balances: visibleBalanceRows.map(({ balance }) => balance),
      getMarkPx: spotMarkPx,
    },
    balancePreferences.hideSmallBalances,
  );
  const perpUsdc = projectPerpUsdcBalance(data.perpUsdcBalance, balancePreferences);
  // Market 筛选项（SIGLA-1289）：从未过滤的全量行派生，宿主当前市场置顶。表格各表的 Active 都是
  // 单一当前市场，Balances/Asset 轴另走 activeAssetKey(s)。
  const activeMarket = { activeMarketKey: activity.activeMarketKey };
  const marketOptions = {
    balances: accountActivityMarketOptions([...perpUsdc.rows, ...balanceRows], {
      activeMarketKey: activity.activeAssetKey,
      activeMarketKeys: activity.activeAssetKeys,
    }),
    positions: accountActivityMarketOptions(positionRows, activeMarket),
    openOrders: accountActivityMarketOptions(activity.openOrders, activeMarket),
    twap: twapProjection.marketOptions,
    tradeHistory: accountActivityMarketOptions(activity.fills, activeMarket),
    fundingHistory: accountActivityMarketOptions(activity.fundings, activeMarket),
    orderHistory: accountActivityMarketOptions(activity.historicalOrders, activeMarket),
  };

  const tabContent = (tab: ActivityTabValue): AccountActivityPanelTab => {
    switch (tab) {
      case "balances":
        return {
          tab,
          count: visibleBalances.length + (perpUsdc.visible === null ? 0 : 1),
          content: readOnly ? (
            <BalancesView
              readOnly
              hideSmall={balancePreferences.hideSmallBalances}
              address={address}
              perpUsdcBalance={perpUsdc.visible}
              spotData={{ balances: visibleBalances, getMarkPx: spotMarkPx, tokens: spotTokens }}
              {...persistedSorting("balances")}
            />
          ) : (
            <OwnBalancesTab
              address={address}
              visibleBalances={visibleBalances}
              allBalances={data.spotBalances}
              getMarkPx={spotMarkPx}
              tokens={spotTokens}
              hideSmall={balancePreferences.hideSmallBalances}
              perpsWithdrawable={data.account.summary?.withdrawable}
              {...persistedSorting("balances")}
            />
          ),
        };
      case "positions":
        return {
          tab,
          count: visiblePositions.length,
          content: readOnly ? (
            <ReadOnlyPositionsView
              positions={visiblePositions}
              read={data.positions.read}
              filteredEmpty={positionsFilteredEmpty}
              emptyText={config.emptyStateText?.positions}
              sorting={persistedSorting("positions")}
            />
          ) : (
            <OwnPositionsTab
              positions={visiblePositions}
              summary={data.account.summary}
              read={data.positions.read}
              filteredEmpty={positionsFilteredEmpty}
              perpOrders={data.perpOrders}
              filteredCoin={positionsFilteredCoin}
              sorting={persistedSorting("positions")}
            />
          ),
        };
      case "outcomes":
        return {
          tab,
          count: visibleOutcomeRows.length,
          content: (
            <OutcomesView
              positions={outcomePositions.positions}
              visibleRows={visibleOutcomeRows}
              isLoading={outcomePositions.isLoading}
              isError={outcomePositions.isError}
              activeMarketKey={activity.activeOutcomePositionMarketKey}
              preferences={outcomesPreferences}
              updateTable={updateTable}
            />
          ),
        };
      case "orders":
        return {
          tab,
          count: tables.openOrders.filteredRows.length,
          countIsLowerBound: data.openOrdersTruncated,
          content: (
            <AccountOpenOrdersView
              rows={tables.openOrders.visibleRows}
              read={activity.openOrdersRead}
              readOnly={readOnly}
              {...persistedSorting("openOrders")}
            />
          ),
        };
      case "twap":
        return {
          tab,
          // 计数 = 可见的运行中 TWAP（与 Positions / Open Orders 同为「看到几行数几行」）。
          count: twapProjection.active.visibleRows.length,
          content: (
            <TwapView
              projection={twapProjection}
              subTab={state.twapSubTab}
              onSubTabChange={state.selectTwapSubTab}
              data={data.twap}
              onClearFilters={() => clearFilters("twap")}
              readOnly={readOnly}
              sorting={{
                active: sessionSorting("twapActive"),
                history: sessionSorting("twapHistory"),
                fills: sessionSorting("twapFills"),
              }}
            />
          ),
        };
      case "chase":
        return {
          tab,
          count: data.chaseCount,
          content: (
            <ChaseView
              sorting={{
                active: sessionSorting("chaseActive"),
                history: sessionSorting("chaseHistory"),
              }}
            />
          ),
        };
      case "tradeHistory":
        return {
          tab,
          content: (
            <AccountTradeHistoryTable
              pageSize={historyPageSize}
              rows={tables.tradeHistory.rows}
              window={tables.tradeHistory.window}
              read={activity.tradeHistoryRead}
              footer={
                historyFooter && (
                  <AccountHistoryFooter
                    links={historyFooter}
                    table="tradeHistory"
                    exportRows={tables.tradeHistory.exportRows}
                  />
                )
              }
              {...persistedSorting("tradeHistory")}
            />
          ),
        };
      case "funding":
        return {
          tab,
          content: (
            <AccountFundingHistoryTable
              pageSize={historyPageSize}
              rows={tables.fundingHistory.rows}
              window={tables.fundingHistory.window}
              read={activity.fundingHistoryRead}
              emptyText={config.emptyStateText?.funding}
              footer={
                historyFooter && (
                  <AccountHistoryFooter
                    links={historyFooter}
                    table="fundingHistory"
                    exportRows={tables.fundingHistory.exportRows}
                  />
                )
              }
              {...persistedSorting("fundingHistory")}
            />
          ),
        };
      case "orderHistory":
        return {
          tab,
          content: (
            <AccountOrderHistoryTable
              pageSize={historyPageSize}
              rows={tables.orderHistory.rows}
              window={tables.orderHistory.window}
              read={activity.orderHistoryRead}
              readOnly={readOnly}
              emptyText={config.emptyStateText?.orderHistory}
              footer={
                historyFooter && <AccountHistoryFooter links={historyFooter} table="orderHistory" />
              }
              {...persistedSorting("orderHistory")}
            />
          ),
        };
    }
  };

  const activeControls = isActivityTabValue(activeTab) ? controlsFor(config, activeTab) : null;
  const extra: ReactNode =
    activeControls !== null && activeControls.size > 0 && isActivityTabValue(activeTab) ? (
      <AccountActivityControls
        activeTab={activeTab}
        controls={activeControls}
        preferences={preferences}
        updateTable={updateTable}
        canSelectActiveMarket={offersActiveMarket(config, activeTab)}
        marketOptions={marketOptions}
      />
    ) : undefined;

  const panel = (
    <AccountActivityPanel
      model={{
        activeTab,
        selectTab,
        isMobile,
        extra,
        extraTabs,
        tabs: config.tabs.map(({ tab }) => tabContent(tab)),
      }}
    />
  );
  // 只读视角看的是别人的账户（vault 等公开数据）：Hide Balances 只管「我的钱」，整面板不打码。
  return readOnly ? <ForeignAccountScope>{panel}</ForeignAccountScope> : panel;
}
