// vault 详情底部 Account State（SIGLA-989）—— 官方同构的只读 9 tab：Balances / Positions / Open Orders / TWAP /
// Trade History / Funding History / Order History / Deposits and Withdrawals / Depositors，默认 Positions。
//
// 数据全走 `@sigla/vaults` headless 门（Parent Vault = 自身 + 全部 Component Vault 合并，普通 vault 单地址退化，
// 与 web 同一套 hook 与投影）；行模型经 `@sigla/portfolio` 的 `projectVaultAccountActivity` 转成 portfolio 行（与 web 共用），
// 筛选 / 空态判据同样取自 `@sigla/portfolio`。
// 卡片复用交易页 / History 屏既有卡的只读形态，无任何写入口（看的是 vault 账户，不是当前登录账户）。
//
// mobile 形态（相对 web 350px 限高内滚表）：卡片随详情页 ScrollView 自然撑高，每 tab 先渲一批、「Show more」追加。
// 控件按官方（Positions = Side + Market；Open Orders / TWAP / Order History = Type + Side + Market；Trade History +
// Role + Aggregate 默认开；Funding History = Side + Market），Balances 的 Asset 下拉省掉（vault 上只有 1~2 行）。
// 偏好只活在本页：看别人的 vault 不该改写自己账户活动的筛选。
import { useState, type ReactElement } from "react";
import { View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { usePerpMarkets } from "@sigla/perps";
import type {
  AccountActivityFilterableTableKey,
  AccountActivityMarketOption,
  AccountActivityPreferences,
  AccountActivityPreferenceTables,
  AccountOpenOrderRow,
} from "@sigla/portfolio";
import {
  clearAccountActivityFilters,
  DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES,
  hasActiveAccountActivityFilters,
  isAccountActivityTwapTypeFilter,
  projectAccountOpenOrders,
  projectAccountPositions,
  projectAccountTwap,
  projectFundingHistoryWindow,
  projectOrderHistoryWindow,
  projectTradeHistoryWindow,
  projectTwapActivityRows,
  projectVaultAccountActivity,
  updateAccountActivityPreferenceTable,
} from "@sigla/portfolio/shell";
import { isValidAddress } from "@sigla/shared-kernel";
import type { SpotMarket } from "@sigla/spot";
import {
  useVaultAccountState,
  useVaultFundingHistory,
  useVaultLedgerUpdates,
  useVaultOpenOrders,
  useVaultOrderHistory,
  useVaultTradeHistory,
  useVaultTwapActivity,
  type VaultDetail,
} from "@sigla/vaults";
import { projectVaultDepositors } from "@sigla/vaults/shell";

import { platformRuntime } from "../../../../../boot/platformRuntime";
import {
  ActivityFilterBar,
  type ActivityFilterPatch,
} from "../../../../../platform/account-activity/ActivityFilterBar";
import { DegradedNotice, LineTabs } from "../../../../../ui";
import {
  FundingCard,
  HISTORY_CARD_SHAPE,
  OrderHistoryCard,
  TradeCard,
  type HistoryCardShape,
} from "../../../../portfolio/activity/historyCards";
import { OrderCard } from "../../../../trade/positions/OrderCard";
import {
  VaultBalanceCards,
  VaultDepositorCard,
  VaultLedgerUpdateCard,
  VaultPositionCard,
} from "./vaultAccountCards";
import { EmptyNote, FilteredCards, PagedCards, VaultCardsLoading } from "./vaultAccountLists";
import { filterKey, rowId } from "./vaultAccountRows";
import { VaultTwapTab } from "./VaultTwapTab";

type VaultAccountTab =
  | "balances"
  | "positions"
  | "openOrders"
  | "twap"
  | "tradeHistory"
  | "fundingHistory"
  | "orderHistory"
  | "ledger"
  | "depositors";

/** tab 顺序同官方 vault 页。 */
const TABS: readonly VaultAccountTab[] = [
  "balances",
  "positions",
  "openOrders",
  "twap",
  "tradeHistory",
  "fundingHistory",
  "orderHistory",
  "ledger",
  "depositors",
];

const NO_ACTIVE_MARKET = undefined;
/** vault 读只收 perp 记录：TWAP 行投影的 spot 市场表恒空。 */
const NO_SPOT_MARKETS: ReadonlyMap<string, SpotMarket> = new Map();

/** vault 读只收 perp 挂单（spot / outcome 两侧恒空），这里把类型收窄给永续挂单卡。 */
function isPerpOpenOrder(
  row: AccountOpenOrderRow,
): row is Extract<AccountOpenOrderRow, { readonly type: "perps" }> {
  return row.type === "perps";
}

export function VaultAccountSection({ detail }: { detail: VaultDetail }) {
  const { t, i18n } = useLingui();
  const [tab, setTab] = useState<VaultAccountTab>("positions");
  const defaultPreferences = DEFAULT_ACCOUNT_ACTIVITY_PREFERENCES;
  const [preferences, setPreferences] = useState<AccountActivityPreferences>(defaultPreferences);

  const accountState = useVaultAccountState(detail);
  const openOrders = useVaultOpenOrders(detail);
  const orderHistory = useVaultOrderHistory(detail, { enabled: tab === "orderHistory" });
  const twap = useVaultTwapActivity(detail, { historyEnabled: tab === "twap" });
  const tradeHistory = useVaultTradeHistory(detail, {
    enabled: tab === "tradeHistory",
    aggregate: preferences.tables.tradeHistory.aggregate,
  });
  const fundingHistory = useVaultFundingHistory(detail, { enabled: tab === "fundingHistory" });
  const ledgerUpdates = useVaultLedgerUpdates(detail, { enabled: tab === "ledger" });
  const perpMarkets = usePerpMarkets();
  const perpByCoin = new Map(perpMarkets.markets.map((market) => [market.coin, market]));

  function updateTable<K extends keyof AccountActivityPreferenceTables>(
    table: K,
    patch: Partial<AccountActivityPreferenceTables[K]>,
  ) {
    setPreferences((current) => updateAccountActivityPreferenceTable(current, table, patch));
  }
  function clearFilters(table: AccountActivityFilterableTableKey) {
    setPreferences((current) => clearAccountActivityFilters(current, table));
  }
  // 各表「有没有生效筛选」（筛选条的清除入口与 filtered-empty 判据共用）。
  const hasActiveFilters: Readonly<Record<AccountActivityFilterableTableKey, boolean>> = {
    openOrders: hasActiveAccountActivityFilters(preferences, "openOrders"),
    positions: hasActiveAccountActivityFilters(preferences, "positions"),
    twap: hasActiveAccountActivityFilters(preferences, "twap"),
    tradeHistory: hasActiveAccountActivityFilters(preferences, "tradeHistory"),
    fundingHistory: hasActiveAccountActivityFilters(preferences, "fundingHistory"),
    orderHistory: hasActiveAccountActivityFilters(preferences, "orderHistory"),
    transfers: hasActiveAccountActivityFilters(preferences, "transfers"),
  };
  function filterBar(
    table: AccountActivityFilterableTableKey,
    values: ActivityFilterPatch,
    marketOptions: ReadonlyArray<AccountActivityMarketOption>,
    onChange: (patch: ActivityFilterPatch) => void,
  ) {
    return (
      // 金库详情整页 ScrollView 已有 `px-gutter`。筛选条自己再留一档页边距，这里拉回满宽，chip 仍对齐卡片。
      <View className="-mx-gutter">
        <ActivityFilterBar
          table={table}
          // 稿的 Positions 方向筛选 All / Long / Short 平铺；币种仍走 sheet。
          flatSide={table === "positions"}
          values={values}
          marketOptions={marketOptions}
          hasActiveMarket={false}
          hasActiveFilters={hasActiveFilters[table]}
          onChange={onChange}
          onClearFilters={() => clearFilters(table)}
        />
      </View>
    );
  }

  // ── 各 tab 的行与计数（计数与卡片同源）──
  const vaultAddress = isValidAddress(detail.id) ? detail.id : undefined;
  const balances = accountState.state;
  const balanceCount = balances ? (balances.perpBalance ? 1 : 0) + balances.spotBalances.length : 0;
  const vault = projectVaultAccountActivity({
    vaultAddress,
    state: accountState.state,
    openOrders: openOrders.state?.orders ?? [],
    orderHistory: orderHistory.rows,
    tradeHistory: tradeHistory.rows,
    fundingHistory: fundingHistory.rows,
    twap: {
      active: twap.active.rows,
      history: twap.history.rows,
      sliceFills: twap.sliceFills.rows,
    },
    perpByCoin,
    network: platformRuntime.network.getCurrentNetwork(),
  });
  const positionsProjection = projectAccountPositions(
    vault.positions,
    preferences.tables.positions,
  );
  const positions =
    vault.summary === undefined
      ? undefined
      : { account: vault.summary, projection: positionsProjection };
  const openOrdersValues = preferences.tables.openOrders;
  const openOrdersProjection = projectAccountOpenOrders({
    rows: vault.openOrders,
    filter: { ...openOrdersValues, activeMarketKey: NO_ACTIVE_MARKET },
    hasActiveFilters: hasActiveFilters.openOrders,
    ordering: openOrdersValues.ordering,
  });
  const openOrdersTruncated = openOrders.state?.isTruncated ?? false;
  const twapRows = projectTwapActivityRows(
    vault.twap,
    { perpByCoin, spotByCoin: NO_SPOT_MARKETS },
    i18n.locale,
  );
  const twapProjection = projectAccountTwap(twapRows, preferences.tables.twap, NO_ACTIVE_MARKET);
  const depositors = projectVaultDepositors(detail.followers);

  // 三张流水表：vaults 已按时间倒序合并（官方同序），不再排序；流水 tab 不截断（编排决策 4）。
  const tradeValues = preferences.tables.tradeHistory;
  const tradeTable = projectTradeHistoryWindow({
    read: { kind: "ready", rows: vault.fills },
    filter: {
      type: tradeValues.type,
      side: tradeValues.side,
      role: tradeValues.role,
      market: tradeValues.market,
    },
    hasActiveFilters: hasActiveFilters.tradeHistory,
    ordering: null,
    locale: i18n.locale,
  });
  const fundingValues = preferences.tables.fundingHistory;
  const fundingTable = projectFundingHistoryWindow({
    read: { kind: "ready", rows: vault.fundings },
    filter: { side: fundingValues.side, market: fundingValues.market },
    hasActiveFilters: hasActiveFilters.fundingHistory,
    ordering: null,
    locale: i18n.locale,
  });
  const orderHistoryValues = preferences.tables.orderHistory;
  const orderHistoryTable = projectOrderHistoryWindow({
    read: { kind: "ready", rows: vault.historicalOrders },
    filter: {
      type: orderHistoryValues.type,
      side: orderHistoryValues.side,
      market: orderHistoryValues.market,
    },
    hasActiveFilters: hasActiveFilters.orderHistory,
    ordering: null,
    locale: i18n.locale,
  });

  // 任一读失败：顶部错误条 + 一键重取失败的那几张，不把失败伪装成空表（同 web）。
  const failedReads = [
    accountState,
    orderHistory,
    twap.history,
    twap.sliceFills,
    tradeHistory,
    fundingHistory,
    ledgerUpdates,
  ].filter((read) => read.isError);

  function loading(shape: HistoryCardShape) {
    return <VaultCardsLoading shape={shape} />;
  }

  function renderTab(): ReactElement {
    switch (tab) {
      case "balances":
        if (accountState.isLoading) return loading(HISTORY_CARD_SHAPE.funding);
        if (balanceCount === 0 || balances === undefined) {
          return <EmptyNote text={t`No balances yet`} testID="vault-balances-empty" />;
        }
        return (
          <View testID="vault-balances-list">
            <VaultBalanceCards
              perpBalance={balances.perpBalance}
              spotBalances={vault.spotBalances}
            />
          </View>
        );
      case "positions": {
        const values = preferences.tables.positions;
        if (accountState.isLoading || perpMarkets.isLoading || positions === undefined)
          return loading(HISTORY_CARD_SHAPE.openOrder);
        const { account, projection } = positions;
        return (
          <View>
            {filterBar("positions", values, projection.marketOptions, (patch) =>
              updateTable("positions", {
                ...(patch.side === undefined ? {} : { side: patch.side }),
                ...(patch.market === undefined ? {} : { market: patch.market }),
              }),
            )}
            <FilteredCards
              key={filterKey(values)}
              rows={projection.visibleRows}
              isFilteredEmpty={projection.isFilteredEmpty}
              emptyText={t`No open positions yet`}
              prefix="vault-positions"
              onClear={() => clearFilters("positions")}
              keyOf={(row) => row.position.coin}
              renderCard={(row, { first }) => (
                <VaultPositionCard row={row} account={account} first={first} />
              )}
            />
          </View>
        );
      }
      case "openOrders":
        if (openOrders.isLoading || perpMarkets.isLoading)
          return loading(HISTORY_CARD_SHAPE.openOrder);
        return (
          <View>
            {filterBar(
              "openOrders",
              openOrdersValues,
              openOrdersProjection.marketOptions,
              (patch) => updateTable("openOrders", patch),
            )}
            <FilteredCards
              key={filterKey(openOrdersValues)}
              rows={openOrdersProjection.visibleRows.filter(isPerpOpenOrder)}
              isFilteredEmpty={openOrdersProjection.isFilteredEmpty}
              emptyText={t`No open orders`}
              prefix="vault-open-orders"
              onClear={() => clearFilters("openOrders")}
              keyOf={(row) => `${row.type}-${String(row.order.oid)}`}
              renderCard={(row, { last }) => (
                <OrderCard
                  order={row.order}
                  market={row.market}
                  leverage={undefined}
                  last={last}
                  onEdit={undefined}
                />
              )}
            />
          </View>
        );
      case "twap":
        return (
          <VaultTwapTab
            filterBar={filterBar(
              "twap",
              preferences.tables.twap,
              twapProjection.marketOptions,
              // 补丁是各表并集形状（Type 含 outcomes），按内核的 TWAP Type 集合收窄后再落。
              ({ type, ...patch }) =>
                updateTable(
                  "twap",
                  type !== undefined && isAccountActivityTwapTypeFilter(type)
                    ? { ...patch, type }
                    : patch,
                ),
            )}
            filterFingerprint={filterKey(preferences.tables.twap)}
            projection={twapProjection}
            read={twap}
            isMarketsLoading={perpMarkets.isLoading}
            onClearFilters={() => clearFilters("twap")}
          />
        );
      case "tradeHistory": {
        const values = tradeValues;
        if (tradeHistory.isLoading || perpMarkets.isLoading)
          return loading(HISTORY_CARD_SHAPE.trade);
        const table = tradeTable;
        return (
          <View>
            {filterBar("tradeHistory", values, table.marketOptions, (patch) =>
              updateTable("tradeHistory", patch),
            )}
            <FilteredCards
              key={filterKey(values)}
              rows={table.read.kind === "ready" ? table.read.rows : []}
              isFilteredEmpty={table.isFilteredEmpty}
              emptyText={t`No trade history`}
              prefix="vault-trades"
              onClear={() => clearFilters("tradeHistory")}
              keyOf={rowId}
              renderCard={(row, { first }) => <TradeCard row={row} first={first} />}
            />
          </View>
        );
      }
      case "fundingHistory": {
        const values = fundingValues;
        if (fundingHistory.isLoading || perpMarkets.isLoading)
          return loading(HISTORY_CARD_SHAPE.funding);
        const table = fundingTable;
        return (
          <View>
            {filterBar("fundingHistory", values, table.marketOptions, (patch) =>
              updateTable("fundingHistory", patch),
            )}
            <FilteredCards
              key={filterKey(values)}
              rows={table.read.kind === "ready" ? table.read.rows : []}
              isFilteredEmpty={table.isFilteredEmpty}
              emptyText={t`No funding history`}
              prefix="vault-funding"
              onClear={() => clearFilters("fundingHistory")}
              keyOf={rowId}
              renderCard={(row, { first }) => <FundingCard row={row} first={first} />}
            />
          </View>
        );
      }
      case "orderHistory": {
        const values = orderHistoryValues;
        if (orderHistory.isLoading || perpMarkets.isLoading)
          return loading(HISTORY_CARD_SHAPE.orderHistory);
        const table = orderHistoryTable;
        return (
          <View>
            {filterBar("orderHistory", values, table.marketOptions, (patch) =>
              updateTable("orderHistory", patch),
            )}
            <FilteredCards
              key={filterKey(values)}
              rows={table.read.kind === "ready" ? table.read.rows : []}
              isFilteredEmpty={table.isFilteredEmpty}
              emptyText={t`No order history`}
              prefix="vault-order-history"
              onClear={() => clearFilters("orderHistory")}
              keyOf={rowId}
              renderCard={(row, { first }) => <OrderHistoryCard row={row} first={first} />}
            />
          </View>
        );
      }
      case "ledger":
        if (ledgerUpdates.isLoading) return loading(HISTORY_CARD_SHAPE.transfer);
        return ledgerUpdates.rows.length === 0 ? (
          <EmptyNote text={t`No deposits or withdrawals`} testID="vault-ledger-empty" />
        ) : (
          <PagedCards
            rows={ledgerUpdates.rows}
            keyOf={rowId}
            renderCard={(row, { first }) => <VaultLedgerUpdateCard row={row} first={first} />}
            testID="vault-ledger-list"
          />
        );
      case "depositors":
        return depositors.rows.length === 0 ? (
          <EmptyNote text={t`No depositor data available.`} testID="vault-depositors-empty" />
        ) : (
          <PagedCards
            rows={depositors.rows}
            // followers 每人一行（`user` 唯一，含字面量 "Leader"）。
            keyOf={(row) => row.user}
            renderCard={(row, { first }) => <VaultDepositorCard row={row} first={first} />}
            testID="vault-depositors-list"
          />
        );
    }
  }

  function withCount(label: string, count: string): string {
    return i18n._(msg({ message: `${ph({ label })} (${ph({ count })})` }));
  }
  const tabLabels: Record<VaultAccountTab, string> = {
    balances: withCount(t`Balances`, String(balanceCount)),
    positions: withCount(t`Positions`, String(positions?.projection.visibleRows.length ?? 0)),
    openOrders: withCount(
      t`Open Orders`,
      `${String(openOrdersProjection.matchingCount)}${openOrdersTruncated ? "+" : ""}`,
    ),
    twap: withCount("TWAP", String(twapProjection.active.visibleRows.length)),
    tradeHistory: t`Trade History`,
    fundingHistory: t`Funding History`,
    orderHistory: t`Order History`,
    ledger: t`Deposits and Withdrawals`,
    depositors: withCount(t`Depositors`, depositors.countLabel),
  };

  return (
    <View testID="vault-account-section" className="mt-1">
      <LineTabs
        scrollable
        testID="vault-account-tab"
        value={tab}
        onChange={setTab}
        options={TABS.map((value) => ({ value, label: tabLabels[value] }))}
      />
      {failedReads.length > 0 && (
        <DegradedNotice
          testID="vault-account-error"
          className="mt-2"
          message={t`Something went wrong fetching this data.`}
          onRetry={() => failedReads.forEach((read) => read.refetch())}
        />
      )}
      <View key={tab} className="pt-3">
        {renderTab()}
      </View>
    </View>
  );
}
