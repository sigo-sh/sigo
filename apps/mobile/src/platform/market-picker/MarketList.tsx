// mobile 统一市场列表（spec §9，SIGLA-845 决策）：picker sheet 与 All markets 页是同一个组件，只有两处参数不同——
//   - 容器 `container`：`sheet`（Trade / 看图顶部选币的原生满屏 sheet，列表走 `SheetFlashList`）vs `page`
//     （统一搜索 push 进来的 All markets 页，原生导航栏、无搜索框，SIGLA-2080；原 Markets tab 整屏随 SIGLA-2081 删除）；
//   - 选中动作 `onSelect`：picker 原地切换当前交易面的市场，All markets 页进详情。
// Trade 选币默认就是这份分类全表（自选 / All / Crypto …），不是搜索空态的涨跌榜；搜索 tab 仍保留发现空态。
// 分类 / 搜索 / 排序 / 列模板语义全部来自 `@sigla/market-selector`，偏好是同一份单 key store，两处天然同步。
//
// 🔒 两个容器是**同一套版式**（SIGLA-869）：一级 tab 横滑 pager（一页一条列表、各自保留滚动位置，见
// `MarketListPage`），搜索态整只 pager 让位给一条结果列表。容器差异只在搜索框外壳与页内列表原语
// （`MarketListRows`），别在这里再分叉出第二条路径。
// `selectMarkets` 非搜索态下**只有各页自己算**（父层靠两个纯谓词判搜索态与 Strict 入口，不再多跑一份
// 全量过滤）；搜索态由结果列表组件算一份。
import { useRef, useState, type RefObject } from "react";
import { View } from "react-native";
import type PagerView from "react-native-pager-view";
import { useLingui } from "@lingui/react/macro";

import {
  isSearchQuery,
  MARKET_SELECTOR_MAIN_TABS,
  setMarketSelectorMainTab,
  showsStrictToggle,
} from "@sigla/market-selector";

import {
  Header,
  SearchField,
  Sheet,
  SheetHeader,
  SwipePager,
  useSheet,
  useSwipeTabsPager,
  type SwipeTabsPagerBinding,
} from "../../ui";
import { useScreenDemand } from "../navigation/screenDemandContext";
import { MarketListMainTabs, MarketListViewHeader } from "./MarketListControls";
import { BadgeInfoNote } from "./MarketListNotes";
import { MarketListPage } from "./MarketListPage";
import type { MarketListContainer, MarketListPageDeps } from "./marketListPresentation";
import type { MarketListRow as Row } from "./marketListProjection";
import type { MarketListBadgeInfo } from "./MarketListRow";
import { MarketListRows } from "./MarketListRows";
import { StrictMenuButton, TokenListChoices } from "./StrictMenu";
import type { TradeSurfaceTarget } from "./tradeTarget";
import { createTabSelectionCache, useMarketList, type MarketListState } from "./useMarketList";
import { useToggleMarketListFavorite } from "./useToggleMarketListFavorite";

export interface MarketListProps {
  readonly container: MarketListContainer;
  readonly onSelect: (row: Row) => void;
  /** picker：当前交易面指着的市场，该行高亮；All markets 页不传。 */
  readonly activeTarget?: TradeSurfaceTarget | null;
}

export function MarketList({ container, onSelect, activeTarget = null }: MarketListProps) {
  const { t } = useLingui();
  const [query, setQuery] = useState("");
  const [badgeInfo, setBadgeInfo] = useState<MarketListBadgeInfo | null>(null);
  const demand = useScreenDemand();
  const toggleFavorite = useToggleMarketListFavorite();
  // page 容器没有搜索框：恒空串，搜索归统一搜索 tab。
  const state = useMarketList(container === "sheet" ? query : "");
  const { mainTab, strict } = state;
  // testID 前缀沿用存量（picker `market-picker-*`），Maestro 存量 flow 不必改名。
  const testIDPrefix = { sheet: "market-picker", page: "all-markets" }[container];
  // 搜索框右侧 `Strict ⌄` 打开的「Token List」（SIGLA-866）：两个容器同一只自持 sheet（ADR-0233）。picker 里它
  // 叠放在选币 sheet 之上，picker 本体保持挂载（横滑各页滚动位置不丢）；All markets 页里它是屏上的根层 sheet。
  const tokenListSheet = useSheet();
  const openTokenList = (): void => void tokenListSheet.present();

  const pagerRef = useRef<PagerView>(null);
  const pager = useSwipeTabsPager(
    MARKET_SELECTOR_MAIN_TABS,
    mainTab,
    setMarketSelectorMainTab,
    pagerRef,
  );

  const deps: MarketListPageDeps = {
    container,
    testIDPrefix,
    activeTarget,
    demand,
    onSelect,
    onToggleFavorite: toggleFavorite,
    onBadgeInfo: setBadgeInfo,
  };

  // 搜索态下 `selectMarkets` 强制 `view="search"`、忽略当前 tab（spec §4）。这里用包里的纯谓词判，
  // **不为此跑一遍全量过滤**——横滑版式下激活页自己已经算过一次，父层再算一次就是同一份重活跑两遍。
  const isSearching = isSearchQuery(state.searchQuery);
  // 稿：Strict 入口只在 All / Spot tab 露出。同样是纯函数结论，不必要整份 selection。
  const showsStrict = showsStrictToggle(isSearching ? "search" : mainTab);

  const searchProps = {
    testID: `${testIDPrefix}-search`,
    clearTestID: `${testIDPrefix}-search-clear`,
    value: query,
    onChangeText: setQuery,
    placeholder: t`Search markets`,
    // 按 ticker 匹配，键盘直接给大写；`done` 键是关键盘的出口。
    autoCapitalize: "characters" as const,
    returnKeyType: "done" as const,
    // 打字（搜索态）时 Strict 入口让位给清除 ×。
    trailing:
      showsStrict && query.length === 0 ? (
        <StrictMenuButton testIDPrefix={testIDPrefix} strict={strict} onPress={openTokenList} />
      ) : null,
  };
  // 长按 dex 徽章弹的说明条：一次点击触发的临时浮层，不属于任何一页，故两个容器都留在页外。
  const badgeNote =
    badgeInfo === null ? null : (
      <BadgeInfoNote
        testIDPrefix={testIDPrefix}
        info={badgeInfo}
        onClose={() => setBadgeInfo(null)}
      />
    );
  // 一级 tab 行：两个容器都是 pager 外的公共头；搜索态整条收起（搜索忽略当前 tab）。
  const mainTabs = isSearching ? null : (
    <MarketListMainTabs testIDPrefix={testIDPrefix} mainTab={mainTab} position={pager.position} />
  );
  const tokenList = (
    <Sheet controller={tokenListSheet} testID={`${testIDPrefix}-token-list-native-sheet`}>
      <TokenListChoices testIDPrefix={testIDPrefix} onDone={() => tokenListSheet.confirm()} />
    </Sheet>
  );
  const body = (
    <MarketListBody
      state={state}
      deps={deps}
      isSearching={isSearching}
      pager={pager}
      pagerRef={pagerRef}
    />
  );

  if (container === "sheet") {
    return (
      <View testID="market-picker-sheet" accessible={false} className="flex-1">
        <SheetHeader title={t`Markets`} titleTestID="market-picker-title" />
        {/* 稿：标题下 4px，搜索与 tab 间距 12；左右 16 与 LineTabs gutter 对齐。
            `done` 键提交即失焦收键盘（单行输入默认 blurAndSubmit）。 */}
        <SearchField {...searchProps} className="mx-gutter mt-[4px]" />
        {mainTabs === null ? null : <View className="mt-[12px]">{mainTabs}</View>}
        {badgeNote}
        {body}
        {tokenList}
      </View>
    );
  }

  // All markets push 页（SIGLA-2080）：搜索归统一搜索页，这里只有一级 tab + 列表；顶部由原生导航栏占。
  // 没有搜索框可挂 `Strict ⌄`：入口挪到导航栏右槽（同样只在 All / Spot tab 露出），全局 Strict 不因此失去开关。
  return (
    <View className="bg-background flex-1">
      <Header
        title={t`All markets`}
        border={false}
        right={
          showsStrict ? (
            <StrictMenuButton testIDPrefix={testIDPrefix} strict={strict} onPress={openTokenList} />
          ) : undefined
        }
      />
      {mainTabs === null ? null : <View className="mt-[4px] px-[4px]">{mainTabs}</View>}
      {badgeNote}
      {body}
      {tokenList}
    </View>
  );
}

/**
 * 列表区：横滑 pager，或搜索态下顶替它的那一条结果列表。两个容器同一套版式。
 *
 * 搜索是正交模式、不是 pager 的第七页（`selectMarkets` 在搜索态强制 `view="search"`、整个忽略当前
 * tab）：整只 pager 让位，清空搜索词后回到原页。pager 重挂时落回**当时**的选中页（`SwipePager`
 * 自己取 `initialPage`）。
 */
function MarketListBody({
  state,
  deps,
  isSearching,
  pager,
  pagerRef,
}: {
  readonly state: MarketListState;
  readonly deps: MarketListPageDeps;
  readonly isSearching: boolean;
  readonly pager: SwipeTabsPagerBinding;
  readonly pagerRef: RefObject<PagerView | null>;
}) {
  if (!isSearching)
    return (
      <SwipePager
        values={MARKET_SELECTOR_MAIN_TABS}
        binding={pager}
        pagerRef={pagerRef}
        testID={deps.testIDPrefix}
        renderPage={(tab) => <MarketListPage state={state} tab={tab} deps={deps} />}
      />
    );
  return <SearchResults state={state} deps={deps} />;
}

/**
 * 搜索态的结果列表。**单独成组件**是为了让 `selectMarkets` 只在这一档跑——非搜索态下各页自己算，
 * 父层再算一份就是同一份重活跑两遍（全 multiverse 的过滤 + 排序）。
 *
 * 搜索态没有页，排序表头因此由这里自备（非搜索态它跟着各自的页走）。搜索结果无子类，
 * `MarketListViewHeader` 在这一档只画表头。搜索态恒为同一张表，打字不重挂、不换 key。
 */
function SearchResults({
  state,
  deps,
}: {
  readonly state: MarketListState;
  readonly deps: MarketListPageDeps;
}) {
  const [selectionCache] = useState(createTabSelectionCache);
  const selection = selectionCache.select(state, state.mainTab, false);
  return (
    <View className="flex-1">
      <MarketListViewHeader testIDPrefix={deps.testIDPrefix} selection={selection} />
      <MarketListRows isActive isLoading={state.isLoading} selection={selection} deps={deps} />
    </View>
  );
}
