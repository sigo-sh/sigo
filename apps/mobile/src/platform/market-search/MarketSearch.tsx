// 统一市场搜索（稿 mobile-search，SIGLA-2080；ADR-0248 起是原生搜索 tab）：搜索框是屏导航栏上的原生搜索栏
// （`Header search`），iOS 由系统摆到底部、选中 tab 即弹键盘、取消回上一个 tab；本件只出列表，`query` 由挂载屏
// 从搜索栏喂进来。列表 = 空态（自选 / 最近 / Traders 头像条 / 涨跌榜 / Browse all / Top traders · 30D）或
// 分组结果 + Ask Bot（`useMarketSearch` → `buildMarketSearchItems`）。
// Trade / 看图顶部选币走 `MarketList` sheet（分类全表），不经本件。
// 本件不认路由：点市场 / Ask Bot / Browse all 全部交给挂载方（搜索 tab 屏）。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  clearRecentMarkets,
  MARKET_TOP_MOVER_MODES,
  recordRecentMarket,
  type MarketTopMoverMode,
} from "@sigla/market-selector";
import { asAddress } from "@sigla/shared-kernel";
import type { TraderRecommendationRow, TraderSearchRow, TraderStripEntry } from "@sigla/users";
import { shortTraderAddress } from "@sigla/users/shell";

import { Chip, ContentScrollAnchor, FlashList, Icon, PillTabs } from "../../ui";
import type { MarketListRow } from "../market-picker/marketListProjection";
import { useToggleMarketListFavorite } from "../market-picker/useToggleMarketListFavorite";
import { useScreenDemand } from "../navigation/screenDemandContext";
import type { TraderTarget } from "../navigation/useOpenTrader";
import { useThemeColors } from "../theme/useThemeColors";
import { clearRecentTraders } from "../users/recentTradersStore";
import { GroupSearchResultRow } from "./GroupSearchRows";
import type { MarketSearchItem, MarketSearchSection } from "./marketSearchItems";
import { MarketSearchRow, MarketSearchRowSkeleton } from "./MarketSearchRow";
import { TopTraderRow, TraderStrip } from "./TraderDiscoveryRows";
import { TraderAddressCard, TraderHint, TraderSearchResultRow } from "./TraderSearchRows";
import { useMarketSearch } from "./useMarketSearch";

/** 冷启动行情未到时涨跌榜位的骨架行数（稿：一档 5 行）。 */
const TOP_MOVERS_SKELETON_ROWS = 5;

/** 行 / 头像条 / 推荐行 → 统一的交易员导航入参；userId 优先，匿名地址兜底。 */
function traderTargetOf(target: {
  readonly userId: string | null;
  readonly address: string | null;
}): TraderTarget | null {
  if (target.userId !== null) return { userId: target.userId };
  return target.address === null ? null : { address: asAddress(target.address) };
}

/** Clear recent：只清「最近看过」，模块级函数避免每次 render 新建。 */
function clearRecentTraderHistory(): void {
  void clearRecentTraders();
}

interface MarketSearchActions {
  readonly onSelect: (row: MarketListRow) => void;
  readonly onOpenTrader: (target: TraderTarget) => void;
  readonly onAskBot: (text: string) => void;
  readonly onBrowseAll: () => void;
  readonly onOpenLeaderboard: () => void;
  /** 打开群页（Groups 分组 / 群目录）。 */
  readonly onOpenGroup: (groupId: string) => void;
  /** Groups 分组的 See all：进带查询词的群目录页。 */
  readonly onSeeAllGroups: (query: string) => void;
}

/** 搜索 tab：`query` 来自屏导航栏上的原生搜索栏。 */
export type MarketSearchProps = MarketSearchActions & {
  readonly entry: "tab";
  readonly query: string;
};

type Item = MarketSearchItem<MarketListRow>;

export function MarketSearch({ query, ...actions }: MarketSearchProps) {
  const listProps = useMarketSearchList(query, actions);
  return (
    // 原生大标题 + 原生搜索栏要跟踪这条列表的滚动：automatic inset 让开导航栏 / 搜索栏 / tab bar，锚把它登记给屏 VC
    <ContentScrollAnchor>
      <FlashList
        testID="market-search-list"
        contentInsetAdjustmentBehavior="automatic"
        {...listProps}
      />
    </ContentScrollAnchor>
  );
}

function useMarketSearchList(query: string, actions: MarketSearchActions) {
  const {
    onSelect,
    onOpenTrader,
    onAskBot,
    onBrowseAll,
    onOpenLeaderboard,
    onOpenGroup,
    onSeeAllGroups,
  } = actions;
  const { t } = useLingui();
  const demand = useScreenDemand();
  const [moverMode, setMoverMode] = useState<MarketTopMoverMode>("gainers");
  const toggleFavorite = useToggleMarketListFavorite();
  const { items, expandTraders } = useMarketSearch(query, moverMode, { showTraders: true });

  // 从搜索打开的市场进「最近」
  const select = (row: MarketListRow) => {
    recordRecentMarket(row.key);
    onSelect(row);
  };
  const openTraderRow = (row: TraderSearchRow) => {
    const target = traderTargetOf({ userId: row.user?.userId ?? null, address: row.address });
    if (target !== null) onOpenTrader(target);
  };
  const openTopTrader = (row: TraderRecommendationRow) => {
    const target = traderTargetOf({ userId: row.user?.userId ?? null, address: row.address });
    if (target !== null) onOpenTrader(target);
  };
  const openStripEntry = (entry: TraderStripEntry) => {
    const target = traderTargetOf(entry);
    if (target !== null) onOpenTrader(target);
  };
  const handlers: ItemHandlers = {
    demand,
    moverMode,
    onMoverMode: setMoverMode,
    onSelect: select,
    onToggleFavorite: toggleFavorite,
    onOpenTraderRow: openTraderRow,
    onOpenTopTrader: openTopTrader,
    onOpenStripEntry: openStripEntry,
    onExpandTraders: expandTraders,
    onAskBot,
    onBrowseAll,
    onOpenGroup,
    onSeeAllGroups: () => onSeeAllGroups(query),
    onOpenLeaderboard,
    onClearRecentTraders: clearRecentTraderHistory,
    loadingLabel: {
      markets: t`Loading markets…`,
      traders: t`Searching traders…`,
      results: t`Loading markets…`,
    },
  };

  return {
    data: items,
    keyExtractor: itemKey,
    getItemType: itemType,
    keyboardDismissMode: "on-drag" as const,
    keyboardShouldPersistTaps: "handled" as const,
    maintainVisibleContentPosition: { disabled: true },
    contentContainerStyle: { paddingBottom: 8 },
    renderItem: ({ item }: { readonly item: Item }) => (
      <SearchItem item={item} handlers={handlers} />
    ),
  };
}

interface ItemHandlers {
  readonly demand: ReturnType<typeof useScreenDemand>;
  readonly moverMode: MarketTopMoverMode;
  readonly onMoverMode: (mode: MarketTopMoverMode) => void;
  readonly onSelect: (row: MarketListRow) => void;
  readonly onToggleFavorite: (row: MarketListRow) => void;
  readonly onOpenTraderRow: (row: TraderSearchRow) => void;
  readonly onOpenTopTrader: (row: TraderRecommendationRow) => void;
  readonly onOpenStripEntry: (entry: TraderStripEntry) => void;
  readonly onExpandTraders: () => void;
  readonly onAskBot: (text: string) => void;
  readonly onBrowseAll: () => void;
  readonly onOpenLeaderboard: () => void;
  readonly onOpenGroup: (groupId: string) => void;
  readonly onSeeAllGroups: () => void;
  readonly onClearRecentTraders: () => void;
  readonly loadingLabel: Readonly<Record<"markets" | "traders" | "results", string>>;
}

function SearchItem({ item, handlers }: { readonly item: Item; readonly handlers: ItemHandlers }) {
  switch (item.type) {
    case "header":
      return (
        <SectionHeader
          section={item.section}
          action={item.action}
          onSeeAll={handlers.onExpandTraders}
          onClearRecentTraders={handlers.onClearRecentTraders}
          onOpenLeaderboard={handlers.onOpenLeaderboard}
          onSeeAllGroups={handlers.onSeeAllGroups}
        />
      );
    case "market":
      return (
        <MarketSearchRow
          row={item.row}
          listKey={item.key}
          demand={handlers.demand}
          onPress={handlers.onSelect}
          onToggleFavorite={handlers.onToggleFavorite}
        />
      );
    case "trader":
      return <TraderSearchResultRow row={item.row} onPress={handlers.onOpenTraderRow} />;
    case "group":
      return <GroupSearchResultRow row={item.row} onPress={handlers.onOpenGroup} />;
    case "traderStrip":
      return <TraderStrip rows={item.rows} onSelect={handlers.onOpenStripEntry} />;
    case "topTrader":
      return <TopTraderRow row={item.row} onPress={handlers.onOpenTopTrader} />;
    case "addressCard":
      return <TraderAddressCard row={item.row} onPress={handlers.onOpenTraderRow} />;
    case "traderHint":
      return <TraderHint hint={item.hint} />;
    case "recents":
      return <RecentChips rows={item.rows} onSelect={handlers.onSelect} />;
    case "moverTabs":
      return <MoverTabs value={handlers.moverMode} onChange={handlers.onMoverMode} />;
    case "browseAll":
      return <BrowseAllRow onPress={handlers.onBrowseAll} />;
    case "askBot":
      return (
        <AskBotRow
          text={item.text}
          mode={item.mode}
          prominent={item.prominent}
          onPress={handlers.onAskBot}
        />
      );
    case "noMatch":
      return <NoMatch text={item.text} />;
    case "loading":
      return (
        <MarketSearchRowSkeleton
          label={handlers.loadingLabel[item.label]}
          count={TOP_MOVERS_SKELETON_ROWS}
        />
      );
  }
}

function SectionHeader({
  section,
  action,
  onSeeAll,
  onClearRecentTraders,
  onOpenLeaderboard,
  onSeeAllGroups,
}: {
  readonly section: MarketSearchSection;
  readonly action: "seeAll" | "seeAllGroups" | "clearRecentTraders" | "leaderboard" | undefined;
  readonly onSeeAll: () => void;
  readonly onClearRecentTraders: () => void;
  readonly onOpenLeaderboard: () => void;
  readonly onSeeAllGroups: () => void;
}) {
  const { t } = useLingui();
  const titles: Record<MarketSearchSection, string> = {
    favorites: t`Favorites`,
    recent: t({ message: "Recent", context: "recent-markets" }),
    tradersStrip: t`Traders`,
    topMovers: t`Top movers`,
    perps: t`Perps`,
    spot: t`Spot`,
    outcome: t({ message: "Outcome", context: "market-kind" }),
    traders: t`Traders`,
    groups: t`Groups`,
    topTraders: t`Top traders · 30D`,
    address: t`Hyperliquid address`,
  };
  return (
    <View className="flex-row items-center justify-between px-gutter pb-[6px] pt-[18px]">
      <Text accessibilityRole="header" className="text-body font-semibold text-muted-foreground">
        {titles[section]}
      </Text>
      {section === "recent" ? (
        <Pressable
          testID="market-search-recent-clear"
          accessibilityRole="button"
          accessibilityLabel={t`Clear recent markets`}
          hitSlop={8}
          onPress={clearRecentMarkets}
        >
          <Text className="text-body text-primary">{t`Clear`}</Text>
        </Pressable>
      ) : action === "seeAll" ? (
        <Pressable
          testID="market-search-traders-see-all"
          accessibilityRole="button"
          hitSlop={8}
          onPress={onSeeAll}
        >
          <Text className="text-body text-primary">{t`See all`}</Text>
        </Pressable>
      ) : action === "seeAllGroups" ? (
        <Pressable
          testID="market-search-groups-see-all"
          accessibilityRole="button"
          hitSlop={8}
          onPress={onSeeAllGroups}
        >
          <Text className="text-body text-primary">{t`See all`}</Text>
        </Pressable>
      ) : action === "clearRecentTraders" ? (
        <Pressable
          testID="market-search-traders-clear-recent"
          accessibilityRole="button"
          accessibilityLabel={t`Clear recently viewed traders`}
          hitSlop={8}
          onPress={onClearRecentTraders}
        >
          <Text className="text-body text-primary">{t`Clear recent`}</Text>
        </Pressable>
      ) : action === "leaderboard" ? (
        <Pressable
          testID="market-search-leaderboard"
          accessibilityRole="link"
          accessibilityLabel={t`Open leaderboard`}
          hitSlop={8}
          onPress={onOpenLeaderboard}
        >
          <Text className="text-body text-primary">{t`Leaderboard`}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function RecentChips({
  rows,
  onSelect,
}: {
  readonly rows: ReadonlyArray<MarketListRow>;
  readonly onSelect: (row: MarketListRow) => void;
}) {
  return (
    <View className="flex-row flex-wrap gap-[8px] px-gutter pb-[4px] pt-[2px]">
      {rows.map((row) => (
        <Chip
          key={row.key}
          variant="suggestion"
          testID={`market-search-recent-${row.display.testKey}`}
          accessibilityLabel={row.display.label}
          onPress={() => onSelect(row)}
        >
          {`${row.display.nameBase}${row.display.nameSuffix ?? ""}`}
        </Chip>
      ))}
    </View>
  );
}

function MoverTabs({
  value,
  onChange,
}: {
  readonly value: MarketTopMoverMode;
  readonly onChange: (mode: MarketTopMoverMode) => void;
}) {
  const { t } = useLingui();
  const labels: Record<MarketTopMoverMode, string> = {
    gainers: t`Gainers`,
    losers: t`Losers`,
    volume: t`Volume`,
    new: t({ message: "New", context: "newly listed markets" }),
  };
  return (
    <View className="px-gutter pb-[6px]">
      <PillTabs
        testID="market-search-movers"
        size="sm"
        options={MARKET_TOP_MOVER_MODES.map((mode) => ({ value: mode, label: labels[mode] }))}
        value={value}
        onChange={onChange}
      />
    </View>
  );
}

function BrowseAllRow({ onPress }: { readonly onPress: () => void }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  return (
    <Pressable
      testID="market-search-browse-all"
      accessibilityRole="button"
      onPress={onPress}
      className="flex-row items-center gap-[12px] px-gutter py-[14px] active:bg-fill-2"
    >
      <View className="h-[32px] w-[32px] items-center justify-center rounded-full bg-fill-2">
        <Icon accessible={false} name="layers-outline" size={18} color={colors.foreground} />
      </View>
      <Text className="flex-1 text-title font-semibold text-foreground">{t`Browse all markets`}</Text>
      <Icon accessible={false} name="chevron-forward" size={16} color={colors.text3} />
    </Pressable>
  );
}

function AskBotRow({
  text,
  mode,
  prominent,
  onPress,
}: {
  readonly text: string;
  readonly mode: "text" | "traders" | "address";
  readonly prominent: boolean;
  readonly onPress: (text: string) => void;
}) {
  const { t, i18n } = useLingui();
  const shortAddress = shortTraderAddress(text);
  const colors = useThemeColors();
  const prompt =
    mode === "traders"
      ? t({ message: `Find traders like @${text}`, comment: "Ask Bot 预填提示：找人" })
      : text;
  const secondary =
    mode === "traders"
      ? prompt
      : mode === "address"
        ? `“${shortAddress}”`
        : t({ message: `“${text}”`, comment: "Ask Bot 行副文案：用户原话加引号" });
  const title = mode === "address" ? t`Ask Bot about this trader` : t`Ask Bot`;
  return (
    <Pressable
      testID="market-search-ask-bot"
      accessibilityRole="button"
      accessibilityLabel={i18n._(msg({ message: `${title}: ${secondary}` }))}
      onPress={() => onPress(prompt)}
      // 无匹配时升顶：强调底卡片（稿 no-match）；有结果时是末行普通行，上面空 8
      className={
        prominent
          ? "mx-gutter mt-[12px] flex-row items-center gap-[12px] rounded-card bg-primary-dim p-[12px]"
          : "mt-[8px] flex-row items-center gap-[12px] px-gutter py-[12px] active:bg-fill-2"
      }
    >
      <View
        className={`h-[32px] w-[32px] items-center justify-center rounded-full ${prominent ? "bg-primary" : "bg-primary-dim"}`}
      >
        <Icon
          accessible={false}
          name="sparkles-outline"
          size={18}
          color={prominent ? colors.primaryForeground : colors.primary}
        />
      </View>
      <View className="min-w-0 flex-1 gap-[2px]">
        <Text className="text-title font-bold text-foreground">{title}</Text>
        <Text numberOfLines={1} className="text-body text-muted-foreground">
          {secondary}
        </Text>
      </View>
      <Icon accessible={false} name="chevron-forward" size={16} color={colors.text3} />
    </Pressable>
  );
}

function NoMatch({ text }: { readonly text: string }) {
  const { t } = useLingui();
  return (
    <Text className="px-gutter pt-[16px] text-center text-body text-muted-foreground">
      {t({ message: `No markets match “${text}”` })}
    </Text>
  );
}

function itemKey(item: Item): string {
  return item.key;
}

function itemType(item: Item): Item["type"] {
  return item.type;
}
