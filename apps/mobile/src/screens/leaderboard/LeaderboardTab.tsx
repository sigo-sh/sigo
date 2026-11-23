// Leaderboard 屏体（SIGLA-1056；SIG-159 起是一级路由 `/leaderboard`，原 Explore 子 tab）—— 功能以 web `/leaderboard` 为准，UI 以设计稿 screen-leaderboard.jsx 为准。
// 规则全走 `@sigla/leaderboard`：读 `useLeaderboard`（公开 stats，访客可用）/ 全局 Rank + 地址与 displayName 搜索
// `projectLeaderboardSearch` / 窗口表现 `projectLeaderboardWindow`（`/shell`）/ 排序偏好 `useLeaderboardOrdering`
// （壳注入 kv storage，重启后保持）/ 格式化走 kernel；本屏只装配与渲染。
//
// 版式：一条 FlashList 装整页——列表头 = 搜索 + 窗口分段 + 列头（排序入口）；数据 = 卡片行；列表尾 = 条数 +
// 排除规则与 ROI 公式说明（同 web 页脚，任何状态都在）。「Load more」按钮每次多露一页（SIGLA-1418，取代触底自动加载），不提供每页条数选择
// （PRD「分页改 FlashList 滚动加载」）；搜索 / 窗口 / 排序任一变化回到第一页，同 web。窗口偏好重启后保持。
// 点行 = 打开该地址的交易员页（SIGLA-2103；ADR-0251「出现交易员的地方都能点」）。
import { useState, type ReactElement } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  useLeaderboard,
  useLeaderboardOrdering,
  useLeaderboardWindow,
  type LeaderboardSortKey,
  type WindowedLeaderboardRow,
} from "@sigla/leaderboard";
import {
  LEADERBOARD_SORT_KEYS,
  LEADERBOARD_WINDOW_OPTIONS,
  parseLeaderboardWindow,
  projectLeaderboardSearch,
  projectLeaderboardWindow,
} from "@sigla/leaderboard/shell";

import { TabBarSpacer } from "../../platform/navigation/TabBarSpacer";
import { useOpenTrader } from "../../platform/navigation/useOpenTrader";
import {
  ChoiceSheet,
  FlashList,
  LoadMoreButton,
  SearchField,
  Segmented,
  Sheet,
  SkeletonList,
  StatePanel,
  useSheet,
} from "../../ui";
import { useLeaderboardSortLabels, useLeaderboardWindowLabels } from "./leaderboardCopy";
import { LeaderboardColumnHeader, LeaderboardTraderRow } from "./LeaderboardRows";

/** Load more 的页长（稿 `LB_PAGE`）。 */
const LEADERBOARD_SCROLL_PAGE_SIZE = 20;

interface LeaderboardListItem {
  readonly item: WindowedLeaderboardRow;
  readonly first: boolean;
}

export function LeaderboardTab() {
  const { t, i18n } = useLingui();
  const openTrader = useOpenTrader();
  const leaderboard = useLeaderboard();
  const [query, setQuery] = useState("");
  const [timeWindow, setTimeWindow] = useLeaderboardWindow();
  const [ordering, selectSortKey] = useLeaderboardOrdering();
  const [shown, setShown] = useState(LEADERBOARD_SCROLL_PAGE_SIZE);
  const resetPaging = () => setShown(LEADERBOARD_SCROLL_PAGE_SIZE);
  const windowLabels = useLeaderboardWindowLabels();
  const sortLabels = useLeaderboardSortLabels(timeWindow);

  const rows = leaderboard.data;
  const searchResults = projectLeaderboardSearch(rows ?? [], query, timeWindow, ordering);
  const items: LeaderboardListItem[] = projectLeaderboardWindow(
    searchResults.slice(0, shown),
    timeWindow,
  ).map((item, index) => ({ item, first: index === 0 }));

  const changeSort = (key: LeaderboardSortKey) => {
    selectSortKey(key);
    resetPaging();
  };

  // 排序 sheet 归本 tab 持有（ADR-0233，SIGLA-1915）；body 读当下的排序态。
  const sortSheet = useSheet();
  const openSort = () => void sortSheet.present();

  const firstReadError = rows === undefined && leaderboard.isError;
  const firstReadLoading = rows === undefined && !leaderboard.isError;

  const empty: ReactElement = firstReadError ? (
    <StatePanel
      testID="leaderboard-error"
      message={t`Leaderboard data unavailable. Check your connection and try again.`}
      onRetry={() => void leaderboard.refetch()}
    />
  ) : firstReadLoading ? (
    // 首读骨架：就绪态版式确定（列头常驻在上方，这里只排卡片行色块）。
    <SkeletonList
      testID="leaderboard-loading"
      accessibilityLabel={t`Loading…`}
      count={8}
      className="gap-3"
      itemClassName="h-[58px] w-full rounded-card"
    />
  ) : (
    <StatePanel testID="leaderboard-empty" message={t`No traders found`} />
  );

  const listHeader = (
    <View className="pt-3.5">
      <SearchField
        testID="leaderboard-search"
        value={query}
        onChangeText={(next) => {
          setQuery(next);
          resetPaging();
        }}
        placeholder={t`Search by wallet address...`}
        className="mb-2.5"
      />
      <View className="mb-4">
        <Segmented
          testID="leaderboard-window"
          options={LEADERBOARD_WINDOW_OPTIONS.map((option) => ({
            value: option.value,
            label: windowLabels[option.label],
          }))}
          value={timeWindow}
          onChange={(next) => {
            setTimeWindow(parseLeaderboardWindow(next));
            resetPaging();
          }}
        />
      </View>
      {/* 列头照稿常驻：加载中也在，首屏不跳动；仅首读失败（只剩错误面板）时收起。 */}
      {!firstReadError && (
        <LeaderboardColumnHeader
          ordering={ordering}
          sortLabel={sortLabels[ordering.key]}
          onOpenSort={openSort}
          // 重选当前列 = 翻转升降（`useLeaderboardOrdering` 同列翻转语义）。
          onFlipDirection={() => changeSort(ordering.key)}
        />
      )}
    </View>
  );

  const listFooter = (
    <View>
      {searchResults.length > 0 && (
        <Text
          testID="leaderboard-count"
          className="mt-2.5 text-center font-mono text-label text-muted-foreground"
        >
          {i18n._(
            msg({
              message: `${ph({ shown: items.length })} of ${ph({ total: searchResults.length })}`,
            }),
          )}
        </Text>
      )}
      <LoadMoreButton
        testID="leaderboard-load-more"
        remaining={searchResults.length - shown}
        onPress={() => setShown((count) => count + LEADERBOARD_SCROLL_PAGE_SIZE)}
      />
      <Text
        testID="leaderboard-footnote"
        className="mx-1 mt-4 text-label leading-[18px] text-muted-foreground"
      >
        {t`Excludes accounts with less than 100k USDC account value and less than 10M USDC trading volume. ROI = PNL / max(100, starting account value + maximum net deposits) for the time window.`}
      </Text>
      <TabBarSpacer />
    </View>
  );

  return (
    <>
      <FlashList
        testID="leaderboard-list"
        data={items}
        keyExtractor={({ item }) => item.row.address}
        renderItem={({ item }) => (
          <LeaderboardTraderRow
            item={item.item}
            first={item.first}
            onPress={() => openTrader({ address: item.item.row.address })}
          />
        )}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={empty}
        ListFooterComponent={listFooter}
        contentContainerClassName="px-gutter pb-6"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        // 排序 / 窗口 / 搜索会整体重排，锚定「上一屏首个可见行」没有意义（同 VaultTab）。
        maintainVisibleContentPosition={{ disabled: true }}
      />
      <Sheet controller={sortSheet} testID="leaderboard-sort-native-sheet">
        <ChoiceSheet<LeaderboardSortKey>
          title={t`Sort by`}
          testID="leaderboard-sort"
          options={LEADERBOARD_SORT_KEYS.map((value) => ({ value, label: sortLabels[value] }))}
          value={ordering.key}
          onSelect={(key) => {
            // 同列不经这里翻转（方向走列头箭头）；换列从升序起，同 web 列头。
            if (key !== ordering.key) changeSort(key);
            sortSheet.confirm();
          }}
        />
      </Sheet>
    </>
  );
}
