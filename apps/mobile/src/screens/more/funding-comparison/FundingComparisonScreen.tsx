// Funding Comparison overlay 屏（SIGLA-1392，push）—— 功能以 web `/funding-comparison` 为准。
// 读模型 / 公式 / 搜索 / 排序 / 偏好全走 `@sigla/perps` 包根 hook（SIGLA-1368）；本屏只装配与渲染。
// 版式：一条 FlashList 装整页——列表头 = 说明 + 搜索 + 周期分段 + 排序行；数据 = 卡片行；滚动加载每次多露一页
//（代替 web 分页）。搜索 / 周期 / 排序任一变化回到第一页，同 web。点行 = 选中该币并进 Trade tab。
import { useState, type ReactElement } from "react";
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import {
  useCoinFavorites,
  useFundingComparisonHorizon,
  useFundingComparisonOrdering,
  useFundingComparisonRows,
  useToggleCoinFavorite,
  type FundingComparisonSortKey,
} from "@sigla/perps";
import { FUNDING_COMPARISON_OPTIONS, projectFundingComparisonTableRows } from "@sigla/perps/shell";

import { useTradeTargetSelection } from "../../../platform/market-picker/tradeTarget";
import {
  ChoiceSheet,
  FlashList,
  Header,
  Screen,
  SearchField,
  Segmented,
  Sheet,
  SkeletonList,
  StatePanel,
  useSheet,
} from "../../../ui";
import { useFundingHorizonLabels, useFundingSortLabels } from "./fundingComparisonCopy";
import { FundingComparisonCardRow, FundingComparisonColumnHeader } from "./FundingComparisonRows";

/** 滚动加载的页长。 */
const SCROLL_PAGE_SIZE = 20;

export function FundingComparisonScreen() {
  const tradeTarget = useTradeTargetSelection();
  const { t } = useLingui();
  const router = useRouter();
  const funding = useFundingComparisonRows();
  const favoriteCoinSet = new Set(useCoinFavorites());
  const toggleFavorite = useToggleCoinFavorite();
  const [horizon, setHorizon] = useFundingComparisonHorizon();
  const [ordering, selectSortKey] = useFundingComparisonOrdering();
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(SCROLL_PAGE_SIZE);
  const resetPaging = () => setShown(SCROLL_PAGE_SIZE);
  const horizonLabels = useFundingHorizonLabels();
  const sortLabels = useFundingSortLabels();

  const searched = projectFundingComparisonTableRows({
    rows: funding.rows,
    horizon,
    ordering,
    favoriteCoins: favoriteCoinSet,
    query,
  });
  const items = searched.slice(0, shown).map((row, index) => ({ row, first: index === 0 }));

  const changeSort = (key: FundingComparisonSortKey) => {
    selectSortKey(key);
    resetPaging();
  };

  // 排序列选择 sheet 由本屏自持（ADR-0233，SIGLA-1917）。
  const sortSheet = useSheet();

  const empty: ReactElement = funding.isError ? (
    <StatePanel
      testID="funding-comparison-error"
      message={t`Funding comparison data unavailable. Check your connection and try again.`}
      onRetry={funding.refetch}
    />
  ) : funding.isPending ? (
    <SkeletonList
      testID="funding-comparison-loading"
      accessibilityLabel={t`Loading…`}
      count={8}
      className="gap-3"
      itemClassName="h-[88px] w-full rounded-card"
    />
  ) : (
    <StatePanel testID="funding-comparison-empty" message={t`No markets found`} />
  );

  const listHeader = (
    <View className="pt-3.5">
      <Text className="mb-3 text-body text-muted-foreground">
        {t`Funding rate differences across exchanges.`}
      </Text>
      <SearchField
        testID="funding-comparison-search"
        value={query}
        onChangeText={(next) => {
          setQuery(next);
          resetPaging();
        }}
        placeholder={t`Search by market`}
        className="mb-2.5"
      />
      <View className="mb-4">
        <Segmented
          small
          testID="funding-comparison-horizon"
          options={FUNDING_COMPARISON_OPTIONS.horizons.map((value) => ({
            value,
            label: horizonLabels[value],
          }))}
          value={horizon}
          onChange={(next) => {
            if (FUNDING_COMPARISON_OPTIONS.isHorizon(next)) setHorizon(next);
            resetPaging();
          }}
        />
      </View>
      {!funding.isPending && !funding.isError && (
        <FundingComparisonColumnHeader
          ordering={ordering}
          sortLabel={sortLabels[ordering.key]}
          onOpenSort={() => void sortSheet.present()}
          // 重选当前列 = 翻转升降（`nextFundingComparisonOrdering` 同列翻转语义）。
          onFlipDirection={() => changeSort(ordering.key)}
        />
      )}
    </View>
  );

  const openCoin = (coin: string) =>
    tradeTarget.open(
      { kind: "perp", locator: coin },
      { openTrade: () => router.navigate("/(tabs)/trade") },
    );

  return (
    <Screen surface="plain">
      <Header title={t`Funding Comparison`} />
      <FlashList
        testID="funding-comparison-list"
        data={items}
        keyExtractor={({ row }) => row.coin}
        renderItem={({ item }) => (
          <FundingComparisonCardRow
            row={item.row}
            horizon={horizon}
            isFavorite={favoriteCoinSet.has(item.row.coin)}
            first={item.first}
            onPress={() => openCoin(item.row.coin)}
            onToggleFavorite={() => toggleFavorite(item.row.coin)}
          />
        )}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={empty}
        contentContainerClassName="px-gutter pb-6"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        // 排序 / 周期 / 搜索会整体重排，锚定「上一屏首个可见行」没有意义（同 LeaderboardTab）。
        maintainVisibleContentPosition={{ disabled: true }}
        onEndReached={() => {
          if (shown < searched.length) setShown((count) => count + SCROLL_PAGE_SIZE);
        }}
      />
      <Sheet controller={sortSheet} testID="funding-comparison-sort-native-sheet">
        <ChoiceSheet<FundingComparisonSortKey>
          title={t`Sort by`}
          testID="funding-comparison-sort"
          options={FUNDING_COMPARISON_OPTIONS.sortKeys.map((value) => ({
            value,
            label: sortLabels[value],
          }))}
          value={ordering.key}
          onSelect={(key) => {
            // 同列不经这里翻转（方向走排序行箭头）；换列从该列默认方向起，同 web 列头。
            if (key !== ordering.key) changeSort(key);
            sortSheet.confirm();
          }}
        />
      </Sheet>
    </Screen>
  );
}
