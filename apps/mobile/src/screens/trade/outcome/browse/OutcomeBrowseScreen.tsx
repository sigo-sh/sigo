// 「结果」tab 根页面 = Outcome 浏览（SIGLA-2166，设计规格 `docs/specs/2026-11-08-outcome-browse-design.md` §3）。
//
// 判官 = 钉住的 canvas 稿 `mobile-trade-outcome.dc.html`：分类胶囊 + 搜索 / 筛选图标、持仓摘要、
// Hero（即将到期 / 成交量最高）、即将到期横滑、All 按分类分段（段头 See all）；单分类视图是成交量排序的全量列表。
//
// 数据 = 浏览投影（SIGLA-2165，`projectOutcomeBrowse`）：筛选 / 排序 / 分段 / 即将到期 / 空分类隐藏全在
// `@sigla/outcome` 的读模型里，本屏只持 UI 状态（分类 / 搜索 / 排序 / deployer / 零成交开关）与渲染。
// 原来的双栏交易面降为独立路由 `/outcome-pro`（`OutcomeProScreen`），详情页顶部有入口。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { Plural, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import {
  useOutcomeCards,
  type OutcomeBrowseCategoryFilter,
  type OutcomeBrowseProjection,
  type OutcomeBrowseSort,
  type OutcomeCardRow,
} from "@sigla/outcome";
import { projectOutcomeBrowse } from "@sigla/outcome/shell";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import { useMinuteClock } from "../../../../platform/clock/useMinuteClock";
import { outcomeDetailHref } from "../../../../platform/market-picker/outcomeTradeEntry";
import { setPendingOutcomeDirection } from "../../../../platform/market-picker/outcomeTradeIntent";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import { TabBarSpacer } from "../../../../platform/navigation/TabBarSpacer";
import { useTabScrollToTopList } from "../../../../platform/navigation/tabScrollToTop";
import {
  EmptyState,
  FlashList,
  IconButton,
  PillTabs,
  SearchField,
  Skeleton,
  SkeletonList,
  StatePanel,
  useSheet,
} from "../../../../ui";
import { OutcomeBrowseCard } from "./OutcomeBrowseCard";
import { OutcomeBrowseEndingSoon } from "./OutcomeBrowseEndingSoon";
import { OutcomeBrowseFiltersSheet } from "./OutcomeBrowseFiltersSheet";
import {
  outcomeBrowseListRows,
  outcomeSortArrow,
  useOutcomeBrowseLabels,
  type OutcomeBrowseLabels,
  type OutcomeBrowseListRow,
} from "./outcomeBrowseFormat";
import { OutcomeBrowseHero, type OutcomeHeroSlide } from "./OutcomeBrowseHero";
import { OutcomeBrowsePositionSummary } from "./OutcomeBrowsePositionSummary";

/** 即将到期横滑最多展示的卡数（稿是横滑短排，不是无限长列表）。 */
const ENDING_SOON_LIMIT = 10;

function rowKey(row: OutcomeBrowseListRow): string {
  return row.kind === "section" ? `section:${row.category}` : row.card.identityKey;
}

/** 段头 / 分区标题（稿：18/23 800 + 右侧 See all）。 */
function BrowseSectionHeading({
  title,
  onSeeAll,
}: {
  readonly title: string;
  readonly onSeeAll?: () => void;
}) {
  const { t } = useLingui();
  return (
    <View className="flex-row items-baseline justify-between px-gutter pb-2.5 pt-[26px]">
      <Text className="text-title-lg font-extrabold text-foreground">{title}</Text>
      {onSeeAll === undefined ? null : (
        <Pressable accessibilityRole="button" hitSlop={8} onPress={onSeeAll}>
          <Text className="text-label font-semibold text-muted-foreground">{t`See all`}</Text>
        </Pressable>
      )}
    </View>
  );
}

/** All 视图顶部的 Hero / 即将到期区；单分类视图换成「N markets · 排序列」。 */
function BrowseListHeader({
  projection,
  labels,
  sort,
  demand,
  onOpen,
}: {
  readonly projection: OutcomeBrowseProjection;
  readonly labels: OutcomeBrowseLabels;
  readonly sort: OutcomeBrowseSort;
  readonly demand: MarketDataDemand;
  readonly onOpen: (slug: string) => void;
}) {
  const { t } = useLingui();
  if (projection.kind === "category") {
    return (
      <View className="flex-row items-center justify-between px-gutter pb-2.5 pt-3.5">
        <Text className="text-label text-muted-foreground">
          <Plural value={projection.cards.length} one="# market" other="# markets" />
        </Text>
        <Text className="text-label text-muted-foreground">{`${labels.sort[sort]} ${outcomeSortArrow(sort)}`}</Text>
      </View>
    );
  }

  const endingSoon = projection.endingSoon.slice(0, ENDING_SOON_LIMIT);
  const slides: OutcomeHeroSlide[] = [];
  const endingFirst = endingSoon[0];
  if (endingFirst !== undefined) slides.push({ card: endingFirst, kind: "endingSoon" });
  if (projection.hero !== null && projection.hero.identityKey !== endingFirst?.identityKey) {
    slides.push({ card: projection.hero, kind: "trending" });
  }

  return (
    <View>
      <OutcomeBrowsePositionSummary />
      <OutcomeBrowseHero slides={slides} demand={demand} onOpen={onOpen} />
      {endingSoon.length === 0 ? null : (
        <View>
          <BrowseSectionHeading title={t`Ending soon`} />
          <OutcomeBrowseEndingSoon cards={endingSoon} onOpen={onOpen} />
        </View>
      )}
    </View>
  );
}

function BrowseSection({
  row,
  labels,
  now,
  onOpen,
  onOpenRow,
  onSeeAll,
}: {
  readonly row: Extract<OutcomeBrowseListRow, { kind: "section" }>;
  readonly labels: OutcomeBrowseLabels;
  readonly now: number;
  readonly onOpen: (slug: string) => void;
  readonly onOpenRow: (row: OutcomeCardRow) => void;
  readonly onSeeAll: () => void;
}) {
  // 稿里「每段前 3 张」；有更多才给 See all（设计规格 §2-4）。
  return (
    <View>
      <BrowseSectionHeading
        title={labels.category[row.category]}
        {...(row.hasMore ? { onSeeAll } : {})}
      />
      <View className="gap-2.5 px-gutter">
        {row.cards.map((card) => (
          <OutcomeBrowseCard
            key={card.identityKey}
            card={card}
            now={now}
            onOpen={onOpen}
            onOpenRow={onOpenRow}
          />
        ))}
      </View>
    </View>
  );
}

/** 加载骨架：照卡片形状（卡头 + 三行 + chips），不是转圈。 */
function BrowseCardSkeleton() {
  return (
    <View className="gap-3 rounded-card bg-card p-3.5">
      <View className="flex-row items-center gap-3">
        <Skeleton className="h-11 w-11 rounded-card" />
        <View className="min-w-0 flex-1 gap-1.5">
          <Skeleton className="h-4 w-full rounded-xs" />
          <Skeleton className="h-3 w-1/2 rounded-xs" />
        </View>
      </View>
      <View className="gap-2">
        <Skeleton className="h-[34px] w-full rounded-full" />
        <Skeleton className="h-[34px] w-full rounded-full" />
      </View>
      <Skeleton className="h-6 w-20 rounded-full" />
    </View>
  );
}

export function OutcomeBrowseScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const demand = useScreenDemand();
  const labels = useOutcomeBrowseLabels();
  const universe = useOutcomeCards(demand);
  const filterSheet = useSheet();
  const listRef = useTabScrollToTopList<OutcomeBrowseListRow>("trade");

  const [category, setCategory] = useState<OutcomeBrowseCategoryFilter>("all");
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [sort, setSort] = useState<OutcomeBrowseSort>("volume");
  const [venue, setVenue] = useState<string | undefined>(undefined);
  const [showEmpty, setShowEmpty] = useState(false);

  const { cards } = universe;
  // 分钟级墙钟：即将到期成员 / 排序 / 倒计时只需要分钟粒度，别每秒重算整屏投影。
  const now = useMinuteClock(demand.display);
  const projection = projectOutcomeBrowse({
    cards,
    filters: { category, query, venue, hideEmpty: !showEmpty },
    sort,
    now,
  });
  const rows = outcomeBrowseListRows(projection);

  const openDetail = (slug: string): void => {
    router.push(outcomeDetailHref(slug));
  };
  // 胶囊：进详情并投递「buy」方向意图（复用 `outcomeTradeIntent`），详情按 slug 预选该结果 / 侧。
  const openRow = (row: OutcomeCardRow): void => {
    setPendingOutcomeDirection(row.slug, "buy");
    router.push(outcomeDetailHref(row.slug));
  };

  const hasFilters = query.trim() !== "" || venue !== undefined || category !== "all";
  const clearFilters = (): void => {
    setCategory("all");
    setQuery("");
    setVenue(undefined);
  };
  const toggleSearch = (): void => {
    if (searchOpen) {
      setSearchOpen(false);
      // 收起搜索即解除过滤：留着一个看不见的查询词等于筛掉了用户看不见的东西。
      setQuery("");
      return;
    }
    setSearchOpen(true);
  };

  const visibleCategories: ReadonlyArray<OutcomeBrowseCategoryFilter> = [
    "all",
    ...projection.visibleCategories,
  ];
  const categoryOptions = visibleCategories.includes(category)
    ? visibleCategories
    : [...visibleCategories, category];

  // 空分类隐藏（设计规格 §2-4）：选项只来自当前条件下有内容的分类；当前选中的分类即使筛空了也留着，
  // 否则胶囊会「跳」到 All，用户看不出自己被筛成了什么。
  let content;
  if (universe.isLoading && cards.length === 0) {
    content = (
      <SkeletonList
        testID="outcome-browse-loading"
        accessibilityLabel={t`Loading outcomes`}
        count={3}
        className="gap-2.5 px-gutter pb-6 pt-3"
        renderItem={() => <BrowseCardSkeleton />}
      />
    );
  } else if (universe.isError && cards.length === 0) {
    content = (
      <StatePanel
        testID="outcome-browse-error"
        fill
        message={t`Couldn’t load outcome markets. Please try again.`}
        onRetry={() => void universe.refetch()}
      />
    );
  } else if (rows.length === 0) {
    content = hasFilters ? (
      <EmptyState
        testID="outcome-browse-filter-empty"
        icon="search"
        title={t`No outcomes match`}
        text={t`Try a different search, category or deployer.`}
        action={{
          label: t`Clear filters`,
          onPress: clearFilters,
          testID: "outcome-browse-clear-filters",
        }}
      />
    ) : !showEmpty && cards.length > 0 ? (
      <EmptyState
        testID="outcome-browse-hidden-empty"
        icon="stats-chart-outline"
        title={t`No liquid markets`}
        text={t`Markets with no 24h volume are hidden by default.`}
        action={{
          label: t`Show zero-volume markets`,
          onPress: () => setShowEmpty(true),
          testID: "outcome-browse-show-empty-inline",
        }}
      />
    ) : (
      <EmptyState
        testID="outcome-browse-empty"
        icon="stats-chart-outline"
        text={t`No outcomes available yet.`}
      />
    );
  } else {
    content = (
      <FlashList
        ref={listRef}
        testID="outcome-browse-list"
        data={rows}
        keyExtractor={rowKey}
        // 排序 / 分类切换会整体重排：锚定上屏首个可见行没有意义（同 All markets / Earn 的口径）。
        maintainVisibleContentPosition={{ disabled: true }}
        ListHeaderComponent={
          <BrowseListHeader
            projection={projection}
            labels={labels}
            sort={sort}
            demand={demand}
            onOpen={openDetail}
          />
        }
        renderItem={({ item }) =>
          item.kind === "section" ? (
            <BrowseSection
              row={item}
              labels={labels}
              now={now}
              onOpen={openDetail}
              onOpenRow={openRow}
              onSeeAll={() => setCategory(item.category)}
            />
          ) : (
            <View className="px-gutter pb-2.5">
              <OutcomeBrowseCard
                card={item.card}
                now={now}
                onOpen={openDetail}
                onOpenRow={openRow}
              />
            </View>
          )
        }
        ListFooterComponent={<TabBarSpacer />}
        contentContainerClassName="pb-2"
      />
    );
  }

  return (
    <View testID="outcome-browse" className="flex-1">
      <View className="flex-row items-center gap-1.5 pl-gutter pr-2 pt-1">
        <PillTabs
          scrollable
          size="md"
          testID="outcome-browse-category"
          className="min-w-0 flex-1"
          value={category}
          onChange={setCategory}
          options={categoryOptions.map((value) => ({ value, label: labels.category[value] }))}
        />
        <IconButton
          testID="outcome-browse-search-toggle"
          name={searchOpen ? "close" : "search"}
          size={32}
          tone="strong"
          accessibilityLabel={searchOpen ? t`Close search` : t`Search outcomes`}
          onPress={toggleSearch}
        />
        <IconButton
          testID="outcome-browse-filter"
          name="options-outline"
          size={32}
          tone="strong"
          active={sort !== "volume" || venue !== undefined || showEmpty}
          accessibilityLabel={t`Filter and sort`}
          onPress={() => void filterSheet.present()}
        />
      </View>
      {searchOpen ? (
        <View className="px-gutter pt-2">
          <SearchField
            testID="outcome-browse-search"
            value={query}
            onChangeText={setQuery}
            placeholder={t`Search outcomes`}
            // eslint-disable-next-line jsx-a11y/no-autofocus -- 搜索框由用户点放大镜主动打开，聚焦是被请求的动作结果
            autoFocus
          />
        </View>
      ) : null}
      <View className="flex-1">{content}</View>
      <OutcomeBrowseFiltersSheet
        controller={filterSheet}
        labels={labels}
        sort={sort}
        venue={venue}
        venues={projection.venues}
        showEmpty={showEmpty}
        onChangeSort={setSort}
        onChangeVenue={setVenue}
        onChangeShowEmpty={setShowEmpty}
      />
    </View>
  );
}
