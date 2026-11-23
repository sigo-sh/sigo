// History 三张表的装配（SIGLA-517）—— 每张表都是同一条管线：
// 账户活动读状态 → `filter → sort → 可见窗口 → 展示投影` → 控件条 + 状态呈现。
// 窗口是 per-shell 配置（SIGLA-705）：mobile 三张历史表各 2000 行；web 独立定自己的值。
//
// 三段全部取自 `@sigla/portfolio` 发布的东西：壳既不自己筛/排/截断（那样两壳会漂），
// 也不在 RN 组件里重算金融派生（ADR-0049）。壳只负责把偏好喂进去、把结果画出来。
// 三张表共用的 `HistoryTableState` 用 `src/ui` 的 FlashList 单门渲染行（ADR-0124）。
import type { ReactElement } from "react";
import { View, type RefreshControlProps } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type {
  AccountActivityHistoryTableKey,
  AccountActivityMarketFilter,
  AccountActivityOrdering,
  AccountActivityPreferences,
  AccountActivityRead,
  AccountActivityRoleFilter,
  AccountActivitySideFilter,
  AccountActivityTypeFilter,
  AccountHistoryTableWindow,
} from "@sigla/portfolio";
import {
  hasActiveAccountActivityFilters,
  projectFundingHistoryWindow,
  projectOrderHistoryWindow,
  projectTradeHistoryWindow,
} from "@sigla/portfolio/shell";

import { ActivityFilterBar } from "../../../platform/account-activity/ActivityFilterBar";
import type { AccountActivityPreferencesRead } from "../../../platform/account-activity/useAccountActivityPreferences";
import { FundingCard, OrderHistoryCard, TradeCard } from "./historyCards";
import { HistoryTableState } from "./HistoryTableState";

// 历史表可见窗口（per-shell 配置，SIGLA-705）：mobile 三张表各 2000 行。web 是另一个常量
// （默认留 30），两壳不共用写死值——窗口大小是壳级决策，不是 context 领域事实。
const ACCOUNT_ACTIVITY_ROW_LIMIT = 2000;

export interface HistoryTableProps {
  readonly activity: AccountActivityRead;
  readonly preferences: AccountActivityPreferences;
  readonly updateTable: AccountActivityPreferencesRead["updateTable"];
  readonly clearFilters: AccountActivityPreferencesRead["clearFilters"];
  /** 表作为屏内 scroller 时的下拉刷新控件（orders / trades 挂，funding 不挂）。 */
  readonly refreshControl?: ReactElement<RefreshControlProps>;
  /** 与屏内非表格 tab 的 ScrollView 同源的 content padding（壳决定，表只套用）。 */
  readonly contentContainerClassName?: string;
}

interface HistoryTableValues {
  readonly market: AccountActivityMarketFilter;
  readonly side: AccountActivitySideFilter;
  readonly ordering: AccountActivityOrdering | null;
  readonly type?: AccountActivityTypeFilter;
  readonly role?: AccountActivityRoleFilter;
  readonly aggregate?: boolean;
}

/** 筛选条钉在 tab 下划线下面。各 tab 共用这一段顶距，不放进滚动容器，避免有的跟着滚、有的不滚。 */
export function HistoryFilters({ children }: { readonly children: ReactElement }) {
  return <View className="pt-gutter">{children}</View>;
}

/** 三张表共用的外壳：控件条 + 窗口反馈 + 状态呈现，只有卡片渲染各不相同。 */
function HistoryTableFrame<TCard extends { readonly id: string }>({
  table,
  tableProps,
  projection,
  values,
  renderCard,
}: {
  table: AccountActivityHistoryTableKey;
  tableProps: HistoryTableProps;
  projection: AccountHistoryTableWindow<TCard>;
  values: HistoryTableValues;
  renderCard: (row: TCard, first: boolean) => ReactElement;
}) {
  const hasActiveFilters = hasActiveAccountActivityFilters(tableProps.preferences, table);
  const clear = () => tableProps.clearFilters(table);
  return (
    <View className="flex-1">
      <HistoryFilters>
        <ActivityFilterBar
          table={table}
          values={values}
          marketOptions={projection.marketOptions}
          hasActiveMarket={tableProps.activity.activeMarketKey !== undefined}
          hasActiveFilters={hasActiveFilters}
          onChange={(patch) => tableProps.updateTable(table, patch)}
          onClearFilters={clear}
        />
      </HistoryFilters>
      <HistoryTableState
        table={table}
        read={projection.read}
        renderRow={renderCard}
        keyExtractor={(row) => row.id}
        refreshControl={tableProps.refreshControl}
        contentContainerClassName={tableProps.contentContainerClassName}
        window={{
          visibleCount: projection.visibleCount,
          matchingCount: projection.matchingCount,
          isTruncated: projection.isTruncated,
          isFilteredEmpty: projection.isFilteredEmpty,
          onClearFilters: clear,
        }}
      />
    </View>
  );
}

export function TradeHistoryTable(props: HistoryTableProps) {
  const { i18n } = useLingui();
  const values = props.preferences.tables.tradeHistory;
  const projection = projectTradeHistoryWindow({
    read: props.activity.tradeHistoryRead,
    filter: {
      type: values.type,
      side: values.side,
      role: values.role,
      market: values.market,
      activeMarketKey: props.activity.activeMarketKey,
    },
    hasActiveFilters: hasActiveAccountActivityFilters(props.preferences, "tradeHistory"),
    // 固定时间倒序（SIGLA-828）：Sort chip 已从这张表移走，忽略偏好里可能还留着的旧排序
    // ——不然升级前设过自定义排序的用户会卡在一个不再可见、也点不掉的排序上。
    ordering: null,
    locale: i18n.locale,
    limit: ACCOUNT_ACTIVITY_ROW_LIMIT,
  });

  return (
    <HistoryTableFrame
      table="tradeHistory"
      tableProps={props}
      projection={projection}
      values={values}
      renderCard={(row, first) => <TradeCard row={row} first={first} />}
    />
  );
}

export function FundingHistoryTable(props: HistoryTableProps) {
  const { i18n } = useLingui();
  const values = props.preferences.tables.fundingHistory;
  const projection = projectFundingHistoryWindow({
    read: props.activity.fundingHistoryRead,
    filter: {
      side: values.side,
      market: values.market,
      activeMarketKey: props.activity.activeMarketKey,
    },
    hasActiveFilters: hasActiveAccountActivityFilters(props.preferences, "fundingHistory"),
    // 固定时间倒序（SIGLA-828），理由同 TradeHistoryTable。
    ordering: null,
    locale: i18n.locale,
    limit: ACCOUNT_ACTIVITY_ROW_LIMIT,
  });

  return (
    <HistoryTableFrame
      table="fundingHistory"
      tableProps={props}
      projection={projection}
      values={values}
      renderCard={(row, first) => <FundingCard row={row} first={first} />}
    />
  );
}

export function OrderHistoryTable(props: HistoryTableProps) {
  const { i18n } = useLingui();
  const values = props.preferences.tables.orderHistory;
  const projection = projectOrderHistoryWindow({
    read: props.activity.orderHistoryRead,
    filter: {
      type: values.type,
      side: values.side,
      market: values.market,
      activeMarketKey: props.activity.activeMarketKey,
    },
    hasActiveFilters: hasActiveAccountActivityFilters(props.preferences, "orderHistory"),
    // 固定时间倒序（SIGLA-828），理由同 TradeHistoryTable。
    ordering: null,
    locale: i18n.locale,
    limit: ACCOUNT_ACTIVITY_ROW_LIMIT,
  });

  return (
    <HistoryTableFrame
      table="orderHistory"
      tableProps={props}
      projection={projection}
      values={values}
      renderCard={(row, first) => <OrderHistoryCard row={row} first={first} />}
    />
  );
}
