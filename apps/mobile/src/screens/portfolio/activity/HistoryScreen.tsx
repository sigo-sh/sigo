// History 屏（mobile-history）—— 账户活动 7 tab（挂单/TWAP/订单历史/成交历史/资金费/利息/充值提现）。
// 对齐 HL 官方 /portfolio 活动面；壳只渲染视图模型（ADR-0049），无金融算术、无写操作（v1 只读）。
// Header 自绘返回顶栏；root native-stack 仅保留边缘侧滑返回。
//
// 数据分两条（SIGLA-517）：
//   - 利息 / 充值提现 → `usePortfolioActivity`（perps-only 的既有活动门）；TWAP 三子表见 `TwapTab`
//     （三子表都读 `usePortfolioTwapActivity`，筛选投影走 `projectAccountTwap`）。
//   - 挂单 / 订单 / 成交 / 资金费四张表 → `useAccountActivity`（跨 Perps / Spot / Outcomes 的
//     账户活动门），因为只有它发布筛选所需的 canonical row identity、Aggregate 的真实 fills
//     读取语义与逐表读状态。`demand` 跟着当前 tab 走：没打开的表不发请求。
//
// Open Orders tab 复用交易页同一套挂单卡与撤单（SIGLA-829）：`OpenOrdersSection` /
// `useMobileCancelFeedback` 从 `../trade/` 原样引入——行按订单所属 context 分派到既有挂单卡，
// 撤单用各 context 发布的成品 cancel action（ADR-0108），壳不重折一遍。与 Trade 屏唯一的差异是
// `allowEdit={false}`（History 不带 Edit）与多一条 `ActivityFilterBar`（Trade 屏挂单区没有筛选
// 条，靠 `PanelHistoryLink` 把筛选需求导到这里）。原 perps-only `usePortfolioActivity().activity.
// openOrders` 读路径与其 `OpenOrderCard` 已随之清理（孤儿）。
//
// 挂单读投影走 `projectOpenOrders`（不起读的折叠，`../trade/useOpenOrdersProjection` 同一份）而不是
// 该文件的 `useOpenOrdersProjection` hook：这一屏已经为其它三张表拉了一份跨 Perps/Spot/Outcomes
// 的 `useAccountActivity`，直接把它递给折叠，不必再起第二条并行的账户活动读 + 重复的市场 map
// 构建（两边读的是同一个账户，没有理由分两条）。
//
// Chase tab 已移除（SIGLA-827）：Chase 运行态没有服务端会话列表可查，只活在客户端常驻 runner
// 里，且没有归属的账户活动读模型——独立成 tab 是这一屏历史上唯一的写路径来源，与设计稿的 7 tab
// 骨架不符，故连同其展示投影一并裁掉。Chase 生命周期（被动停机）仍由交易页 `chase/` 承载。
import { useRef, useState, type ReactNode } from "react";
import { ScrollView, Text, View } from "react-native";
import type PagerView from "react-native-pager-view";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { usePerpMarkets } from "@sigla/perps";
import {
  useAccountActivity,
  usePortfolioActivity,
  usePortfolioTwapActivity,
  type AccountActivityRead,
  type AccountTwapSubTableProjection,
  type PortfolioTransferActivityRow,
} from "@sigla/portfolio";
import {
  hasActiveAccountActivityFilters,
  isAccountActivityTwapTypeFilter,
  projectAccountTransfers,
  projectAccountTwap,
} from "@sigla/portfolio/shell";
import type { Address } from "@sigla/shared-kernel";

import { ActivityFilterBar } from "../../../platform/account-activity/ActivityFilterBar";
import {
  useAccountActivityPreferences,
  type AccountActivityPreferencesRead,
} from "../../../platform/account-activity/useAccountActivityPreferences";
import { useAuthedAddress } from "../../../platform/auth/AuthGate";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import {
  Header,
  LineTabs,
  PillTabs,
  PullRefreshControl,
  Screen,
  SwipePager,
  useSwipeTabsPager,
} from "../../../ui";
import { OpenOrdersSection } from "../../trade/OpenOrdersSection";
import { TwapCardRow } from "../../trade/positions/TwapCard";
import { useTwapTerminateActions } from "../../trade/twapTerminateActions";
import {
  useMobileCancelFeedback,
  type MobileCancelFeedback,
} from "../../trade/useMobileCancelFeedback";
import { projectOpenOrders } from "../../trade/useOpenOrdersProjection";
import {
  HISTORY_CARD_SHAPE,
  HistoryCardListSkeleton,
  InterestCard,
  TradeCard,
  TransferCard,
  TwapHistoryCard,
} from "./historyCards";
import {
  FundingHistoryTable,
  HistoryFilters,
  OrderHistoryTable,
  TradeHistoryTable,
} from "./historyTables";
import { FilteredEmptyNote } from "./HistoryTableState";

type TabKey = "open" | "twap" | "orders" | "trades" | "funding" | "interest" | "transfers";

const TABS: readonly TabKey[] = [
  "open",
  "twap",
  "orders",
  "trades",
  "funding",
  "interest",
  "transfers",
];

/**
 * 列表内容边距（SIGLA-705）。筛选条不在列表里：左右页边距和 tab 下的顶距归 `HistoryFilters`，
 * 这里不再加 `pt-*`，否则三张表和其余 tab 的 chip 会错开。
 */
const HISTORY_LIST_PADDING = "px-gutter pb-6";
const HISTORY_PAGE_SCROLL_PADDING = "pb-6";

/** 筛选条下面的卡片 / 空态。筛选条是满宽横滑，不要把这一层套到它外面。 */
function HistoryBody({ children }: { children: ReactNode }) {
  return <View className="px-gutter">{children}</View>;
}

function EmptyNote({ text }: { text: string }) {
  return <Text className="font-normal py-10 text-center text-body text-text-3">{text}</Text>;
}

/**
 * 该 tab 有没有自己的整表刷新通道。
 *
 * 只有订单 / 成交两张历史表有：它们是这一屏唯一没有自动通道的读（`refetchInterval: false`，
 * 不下拉就不更新）。其余 5 个 tab 有 WS / 轮询 / 本地运行态，给它们挂下拉刷新等于承诺
 * 一件不会发生的事，故这里返回 undefined、控件也就不挂。刷的是**整表**（该表的
 * perps / spot / outcome 三条来源），单飞与边界在 `@sigla/portfolio` 那一侧
 * （见该 context 的「历史表手势刷新」词条）。
 */
function refreshChannelFor(
  tab: TabKey,
  activity: AccountActivityRead,
): { readonly refreshing: boolean; readonly refresh: () => Promise<unknown> } | undefined {
  if (tab === "orders") {
    return {
      refreshing: activity.isRefreshingOrderHistory,
      refresh: activity.refreshOrderHistory,
    };
  }
  if (tab === "trades") {
    return {
      refreshing: activity.isRefreshingTradeHistory,
      refresh: activity.refreshTradeHistory,
    };
  }
  return undefined;
}

type TwapSub = "active" | "history" | "fills";

/**
 * TWAP 子 tab 条（SIGLA-834 照 mockup）：pill 样式——选中态 `fill-2` 底 + 粗体前景色，未选中
 * 透明底 + 弱化色；Active 带运行中母单数（为 0 时不印括号，同稿 `n ? (n) : ""`）。
 * 仅此一处消费，不进 `src/ui`（`Segmented` 是等分填充轨道，与稿的 pill 形态不同）。
 */
function TwapSubTabs({
  value,
  activeCount,
  onChange,
}: {
  value: TwapSub;
  activeCount: number;
  onChange: (value: TwapSub) => void;
}) {
  const { t, i18n } = useLingui();
  const options: ReadonlyArray<{ value: TwapSub; label: string }> = [
    {
      value: "active",
      label:
        activeCount > 0
          ? i18n._(msg({ message: `Active (${ph({ count: activeCount })})` }))
          : t`Active`,
    },
    { value: "history", label: t`History` },
    { value: "fills", label: t`Fill History` },
  ];
  return (
    <PillTabs
      options={options}
      value={value}
      onChange={onChange}
      testID="history-twap-sub"
      className="mb-2"
    />
  );
}

/** TWAP 子表的三态：filtered-empty / 该子表零记录 / 行（三子表同一判据，SIGLA-835）。 */
function TwapSubRows<T>({
  projection,
  emptyText,
  onClear,
  renderRows,
}: {
  projection: AccountTwapSubTableProjection<T>;
  emptyText: string;
  onClear: () => void;
  renderRows: (rows: ReadonlyArray<T>) => ReactNode;
}) {
  const { t } = useLingui();
  if (projection.isFilteredEmpty) {
    return (
      <FilteredEmptyNote
        prefix="history-twap"
        text={t`No TWAP records match these filters`}
        onClear={onClear}
      />
    );
  }
  if (projection.visibleRows.length === 0) return <EmptyNote text={emptyText} />;
  return renderRows(projection.visibleRows);
}

/**
 * TWAP tab（懒挂载：仅本组件渲染时才拉 TWAP 读）。
 *
 * Active 子表与交易页 Strategy 面同源（SIGLA-834）：同一份 `useTwapStates` 读（经
 * `usePortfolioTwapActivity` 转发）、同一张 `TwapCardRow` 卡与同一个 Terminate 动作
 * （`useTwapTerminateActions` 按 coin 路由到永续 / 现货的 HL `twapCancel`，ADR-0108），反馈复用本屏 `useMobileCancelFeedback`。
 * Fill History 与 Trade History 同一张 `TradeCard`（含 Closed PnL 与 ↗）；HL 的 TWAP 子单成交 hash
 * 恒为全 0 占位符（官方文档 userTwapSliceFills：https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint），
 * 内核据此发 `hasExplorerLink: false`，卡上 ↗ 因而不出现——链一个全 0 hash 只会打开空页。
 *
 * 筛选（SIGLA-835，照 mockup `screen-history.jsx` L1894-1919）：三子表共用一条 Market / Type / Side
 * 筛选条，谓词、Market 选项与「筛没了 vs 该子表本来就空」判据取自 `@sigla/portfolio` 的
 * `projectAccountTwap`，壳只喂偏好。`Active (n)` 的计数照稿取未筛选的运行中母单数。
 */
function TwapTab({
  address,
  activeMarketKey,
  feedback,
  preferences,
  updateTable,
  clearFilters,
}: {
  address: Address;
  activeMarketKey: string | undefined;
  feedback: MobileCancelFeedback;
} & Pick<AccountActivityPreferencesRead, "preferences" | "updateTable" | "clearFilters">) {
  const { t, i18n } = useLingui();
  const [sub, setSub] = useState<TwapSub>("active");
  const terminateActionFor = useTwapTerminateActions();
  const twap = usePortfolioTwapActivity(address, i18n.locale, useScreenDemand());
  const values = preferences.tables.twap;
  const projection = projectAccountTwap(twap, values, activeMarketKey);
  const hasActiveFilters = hasActiveAccountActivityFilters(preferences, "twap");
  const clear = () => clearFilters("twap");

  // 子表分派用 early return 而非嵌套三元（react.md 反「三元地狱」）。
  function renderSub() {
    if (sub === "active") {
      return (
        <TwapSubRows
          projection={projection.active}
          emptyText={t`No active TWAP orders`}
          onClear={clear}
          renderRows={(rows) =>
            rows.map((row, index) => (
              <TwapCardRow
                key={row.id}
                twap={row.twap}
                market={row.market}
                last={index === rows.length - 1}
                terminateActionFor={terminateActionFor}
                feedback={feedback}
              />
            ))
          }
        />
      );
    }
    // History / Fills 两个子表自持取数（Active 来自 twapStates）：加载中按各自的卡形状铺骨架
    // （SIGLA-643）。旧行为是直接印「没有 TWAP 历史」——那是在数据还没到时断言账户是空的。
    if (twap.isLoading) {
      return (
        <HistoryCardListSkeleton
          {...(sub === "history" ? HISTORY_CARD_SHAPE.twapHistory : HISTORY_CARD_SHAPE.twapFills)}
          label={t`Loading…`}
        />
      );
    }
    if (sub === "history") {
      return (
        <TwapSubRows
          projection={projection.history}
          emptyText={t`No TWAP history`}
          onClear={clear}
          renderRows={(rows) =>
            rows.map((r, i) => <TwapHistoryCard key={r.id} row={r} first={i === 0} />)
          }
        />
      );
    }
    return (
      <TwapSubRows
        projection={projection.fills}
        emptyText={t`No TWAP fills`}
        onClear={clear}
        renderRows={(rows) => rows.map((r, i) => <TradeCard key={r.id} row={r} first={i === 0} />)}
      />
    );
  }

  return (
    <View className="flex-1">
      <HistoryFilters>
        <ActivityFilterBar
          table="twap"
          values={values}
          marketOptions={projection.marketOptions}
          hasActiveMarket={activeMarketKey !== undefined}
          hasActiveFilters={hasActiveFilters}
          // 补丁是各表并集形状（Type 含 outcomes），按内核的 TWAP Type 集合收窄后再落库。
          onChange={({ type, ...patch }) =>
            updateTable(
              "twap",
              type !== undefined && isAccountActivityTwapTypeFilter(type)
                ? { ...patch, type }
                : patch,
            )
          }
          onClearFilters={clear}
        />
      </HistoryFilters>
      <ScrollView className="flex-1" contentContainerClassName={HISTORY_PAGE_SCROLL_PADDING}>
        <HistoryBody>
          <TwapSubTabs value={sub} activeCount={twap.active.length} onChange={setSub} />
          {renderSub()}
        </HistoryBody>
      </ScrollView>
    </View>
  );
}

/** 转账列表的四态：骨架 / filtered-empty / 账户零记录 / 卡片。 */
function TransferRows({
  rows,
  visibleRows,
  isLoading,
  isFilteredEmpty,
  onClear,
}: {
  rows: ReadonlyArray<PortfolioTransferActivityRow>;
  visibleRows: ReadonlyArray<PortfolioTransferActivityRow>;
  isLoading: boolean;
  isFilteredEmpty: boolean;
  onClear: () => void;
}) {
  const { t } = useLingui();
  if (isLoading && rows.length === 0) {
    return <HistoryCardListSkeleton {...HISTORY_CARD_SHAPE.transfer} label={t`Loading…`} />;
  }
  if (isFilteredEmpty) {
    return (
      <FilteredEmptyNote
        prefix="history-transfers"
        text={t`No transfers match these filters`}
        onClear={onClear}
      />
    );
  }
  if (visibleRows.length === 0) return <EmptyNote text={t`No transfer history`} />;
  return visibleRows.map((r, i) => <TransferCard key={r.id} row={r} first={i === 0} />);
}

/**
 * Deposits & Withdrawals tab（SIGLA-833）：Action 一个筛选轴。谓词与「筛没了 vs 账户零记录」
 * 判据取自 `@sigla/portfolio` 的 `projectAccountTransfers`，壳只喂偏好、画 chip 与卡。
 * 转账卡无币圆、无页脚，单列 KV（Source / Destination / Fee），时间并进表头。
 */
function TransfersTab({
  rows,
  isLoading,
  preferences,
  updateTable,
  clearFilters,
}: {
  rows: ReadonlyArray<PortfolioTransferActivityRow>;
  isLoading: boolean;
} & Pick<AccountActivityPreferencesRead, "preferences" | "updateTable" | "clearFilters">) {
  const values = preferences.tables.transfers;
  const { visibleRows, isFilteredEmpty } = projectAccountTransfers(rows, values.action);
  const hasActiveFilters = hasActiveAccountActivityFilters(preferences, "transfers");
  const clear = () => clearFilters("transfers");

  return (
    <View className="flex-1">
      <HistoryFilters>
        <ActivityFilterBar
          table="transfers"
          values={values}
          marketOptions={[]}
          hasActiveMarket={false}
          hasActiveFilters={hasActiveFilters}
          onChange={(patch) => updateTable("transfers", patch)}
          onClearFilters={clear}
        />
      </HistoryFilters>
      <ScrollView className="flex-1" contentContainerClassName={HISTORY_PAGE_SCROLL_PADDING}>
        <HistoryBody>
          <TransferRows
            rows={rows}
            visibleRows={visibleRows}
            isLoading={isLoading}
            isFilteredEmpty={isFilteredEmpty}
            onClear={clear}
          />
        </HistoryBody>
      </ScrollView>
    </View>
  );
}

export function HistoryScreen() {
  const { t, i18n } = useLingui();
  const address = useAuthedAddress();
  const [tab, setTab] = useState<TabKey>("open");
  const demand = useScreenDemand();
  const { activity, isLoading } = usePortfolioActivity(address, demand, i18n.locale);
  const { preferences, updateTable, clearFilters } = useAccountActivityPreferences();
  // Aggregate 必须改变**真实的 fills 读取**（HL `aggregateByTime`），不是壳内合并相邻卡片，
  // 故偏好直接喂进账户活动门；`demand` 让没打开的表不发请求。
  // surface 取 `perp`：History 是账户级屏，`Active` 市场跟随原生壳的永续交易市场。
  const accountActivity = useAccountActivity(address, {
    surface: "perp",
    screenDemand: demand,
    aggregateFills: preferences.tables.tradeHistory.aggregate,
    demand: {
      orderHistory: tab === "orders",
      tradeHistory: tab === "trades",
      fundingHistory: tab === "funding",
    },
  });
  // 与 Trade 屏挂单区同一份纯折叠（SIGLA-829）：喂的是本屏已经拉好的 `accountActivity` /
  // `preferences`，不另起一条并行的账户活动读——过滤 / 排序 / 两类空态判据仍同源，
  // 「看到什么就撤什么」不靠两屏各自再筛一遍。
  const perpMarkets = usePerpMarkets();
  const openOrders = projectOpenOrders({
    activity: accountActivity,
    isMarketsReady: perpMarkets.isReady,
    preferences,
    updateTable,
    clearFilters,
  });
  const cancelFeedback = useMobileCancelFeedback();
  const refreshChannel = refreshChannelFor(tab, accountActivity);
  const historyTableProps = {
    activity: accountActivity,
    preferences,
    updateTable,
    clearFilters,
    // 下拉刷新控件从外层 ScrollView 挪进表格自己的 FlashList（SIGLA-705）：三张历史表现在是
    // 屏内 scroller，orders / trades 有整表刷新通道，funding 不给。
    refreshControl: refreshChannel ? (
      <PullRefreshControl
        refreshing={refreshChannel.refreshing}
        onRefresh={() => void refreshChannel.refresh()}
      />
    ) : undefined,
    contentContainerClassName: HISTORY_LIST_PADDING,
  };
  const pagerRef = useRef<PagerView>(null);
  const pager = useSwipeTabsPager(TABS, tab, setTab, pagerRef);

  function renderContent(value: TabKey) {
    if (address === undefined) {
      return (
        <View className="px-gutter pt-gutter">
          <EmptyNote text={t`Sign in to view your history`} />
        </View>
      );
    }

    switch (value) {
      case "open":
        return (
          <View className="flex-1">
            <HistoryFilters>
              <ActivityFilterBar
                table="openOrders"
                values={openOrders.values}
                marketOptions={openOrders.projection.marketOptions}
                hasActiveMarket={openOrders.hasActiveMarket}
                hasActiveFilters={openOrders.hasActiveFilters}
                onChange={openOrders.onChange}
                onClearFilters={openOrders.onClearFilters}
              />
            </HistoryFilters>
            <ScrollView className="flex-1" contentContainerClassName={HISTORY_PAGE_SCROLL_PADDING}>
              <HistoryBody>
                {openOrders.isLoading && openOrders.projection.totalCount === 0 ? (
                  <HistoryCardListSkeleton {...HISTORY_CARD_SHAPE.openOrder} label={t`Loading…`} />
                ) : (
                  // 无 Edit（SIGLA-829 AC）：改单入口只留在 Trade 屏，History 只出 Cancel。
                  <OpenOrdersSection
                    address={address}
                    read={openOrders}
                    feedback={cancelFeedback}
                    allowEdit={false}
                  />
                )}
              </HistoryBody>
            </ScrollView>
          </View>
        );
      case "twap":
        return (
          <TwapTab
            address={address}
            activeMarketKey={accountActivity.activeMarketKey}
            feedback={cancelFeedback}
            preferences={preferences}
            updateTable={updateTable}
            clearFilters={clearFilters}
          />
        );
      // 三张历史表各自跑 `filter → sort → 可见窗口 → 展示投影`，并各读自己的状态
      // （SIGLA-519）：零行只在对应来源全部成功返回时才叫空历史，失败有失败的说法与 Retry。
      // 窗口是 per-shell 配置（SIGLA-705）：mobile 三张表各 2000 行。
      case "orders":
        return <OrderHistoryTable {...historyTableProps} />;
      case "trades":
        return <TradeHistoryTable {...historyTableProps} />;
      case "funding":
        return <FundingHistoryTable {...historyTableProps} />;
      case "interest":
        // 利息没有筛选条。内容自己留和筛选条一样的顶距，避免贴着 tab 下划线。
        return (
          <ScrollView className="flex-1" contentContainerClassName="pb-6 pt-gutter">
            <HistoryBody>
              {isLoading && activity.interest.length === 0 ? (
                <HistoryCardListSkeleton {...HISTORY_CARD_SHAPE.interest} label={t`Loading…`} />
              ) : activity.interest.length === 0 ? (
                <EmptyNote text={t`No interest history`} />
              ) : (
                activity.interest.map((r, i) => <InterestCard key={r.id} row={r} first={i === 0} />)
              )}
            </HistoryBody>
          </ScrollView>
        );
      case "transfers":
        return (
          <TransfersTab
            rows={activity.transfers}
            isLoading={isLoading}
            preferences={preferences}
            updateTable={updateTable}
            clearFilters={clearFilters}
          />
        );
    }
  }

  // 横滑（SIGLA-838）：相邻页在场（选中±1）但只挂载**当前提交的** tab 的真实内容——`tab` 只在
  // `onPageSelected` 落定时才变，拖拽途中相邻页留空壳、不碰任何数据 hook，避免 orders/trades/
  // funding/TWAP 四组账户活动读因为「碰巧滑到隔壁」而白白多发（HL rate limit 吃过 429 风暴）。
  function renderPage(value: TabKey) {
    if (value !== tab) return null;
    // 每个 tab 自己带滚动容器：三张历史表是 FlashList，其余是 ScrollView。
    // 筛选条在容器外面，版式不因「这页用哪种列表」而变。
    return renderContent(value);
  }

  return (
    <Screen surface="plain">
      <Header title={t`History`} border={false} />
      {/* 导航栏下面留一档页边距。LineTabs 文字顶到栏底，没有这一层就贴着返回键。 */}
      <View className="pt-gutter">
        <LineTabs
          scrollable
          gutter
          testID="history-tab"
          value={tab}
          onChange={setTab}
          position={pager.position}
          options={TABS.map((tabKey) => ({
            value: tabKey,
            label:
              tabKey === "open"
                ? t`Open Orders`
                : tabKey === "twap"
                  ? "TWAP"
                  : tabKey === "orders"
                    ? t`Order History`
                    : tabKey === "trades"
                      ? t`Trade History`
                      : tabKey === "funding"
                        ? t`Funding History`
                        : tabKey === "interest"
                          ? t`Interest`
                          : t`Deposits & Withdrawals`,
          }))}
        />
      </View>
      <SwipePager
        values={TABS}
        binding={pager}
        pagerRef={pagerRef}
        renderPage={renderPage}
        testID="history-tab"
      />
    </Screen>
  );
}
