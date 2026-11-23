// mobile 市场列表的控件区：一级 tab（文字 + 下划线）/ 子类文字行 / 排序表头（spec §1 / §5 / §7，
// 形态照 market-picker.jsx）。纯渲染：可见项与生效值全部来自 `selectMarkets` 的结果，点击直接写共享偏好
// store（All markets 页与统一搜索同读一份）。Strict 入口在导航栏右槽（`StrictMenuButton`），不在这里。
import { View } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import { useLingui } from "@lingui/react/macro";

import {
  MARKET_SELECTOR_MAIN_TABS,
  MARKET_SELECTOR_SUB_TAB_GROUPS,
  setMarketSelectorMainTab,
  setMarketSelectorSubTab,
  type MarketSelectorMainTab,
  type MarketSelectorSelection,
  type MarketSelectorSubTabGroup,
} from "@sigla/market-selector";
import { useSpotQuoteLabels } from "@sigla/spot";

import { LineTabs } from "../../ui";
import { useScreenDemand } from "../navigation/screenDemandContext";
import { PreIpoNote } from "./MarketListNotes";
import type { MarketListRow } from "./marketListProjection";
import { MarketListSortHeader } from "./MarketListSortHeader";
import { useSubTabLabel } from "./useSubTabLabel";

/**
 * 一级 tab 行——**留在 pager 外面**，是页身的公共头，本身不随横滑位移（位移的只有它的指示条，
 * 读 pager 每帧喂的分数 tab 位）。两个容器同此。
 *
 * `LineTabs` 的横滑 `ScrollView` 包在 `flex-row` 里，不是 sheet 列的直接子节点，
 * 不会被 RN 默认 `flexGrow: 1` 撑成半个 sheet。
 */
export function MarketListMainTabs({
  testIDPrefix,
  mainTab,
  position,
}: {
  readonly testIDPrefix: string;
  readonly mainTab: MarketSelectorMainTab;
  /** pager 每帧喂的分数 tab 位，指示条据此跟手插值。 */
  readonly position: SharedValue<number>;
}) {
  const { t } = useLingui();
  const labels: Record<MarketSelectorMainTab, string> = {
    favorites: t`Favorites`,
    all: t`All`,
    crypto: t`Crypto`,
    tradfi: t`TradFi`,
    spot: t`Spot`,
    outcome: t({ message: "Outcome", context: "market-kind" }),
  };
  return (
    <LineTabs
      options={MARKET_SELECTOR_MAIN_TABS.map((value) => ({ value, label: labels[value] }))}
      value={mainTab}
      onChange={setMarketSelectorMainTab}
      size="lg"
      scrollable
      gutter
      position={position}
      testID={`${testIDPrefix}-tab`}
    />
  );
}

function SubTabs({
  testIDPrefix,
  group,
  subTabs,
  activeSubTab,
}: {
  readonly testIDPrefix: string;
  readonly group: MarketSelectorSubTabGroup;
  readonly subTabs: ReadonlyArray<string>;
  readonly activeSubTab: string | null;
}) {
  const labelOf = useSubTabLabel();
  // Spot 计价币子类键是 L1 名（USDT0），chip 文案走显示名（USDT，ADR-0167）。
  const spotQuoteLabels = useSpotQuoteLabels(useScreenDemand());
  return (
    // 子类是一级 tab 下的第二层：`sm` 档压低字号与一级拉开层级。
    <View className="pt-1">
      <LineTabs
        options={subTabs.map((value) => ({
          value,
          label: (group === "spot" ? spotQuoteLabels.get(value) : undefined) ?? labelOf(value),
        }))}
        value={activeSubTab ?? ""}
        onChange={(value) => setMarketSelectorSubTab(group, value)}
        size="sm"
        scrollable
        gutter
        showBorder={false}
        testID={`${testIDPrefix}-subtab-${group}`}
      />
    </View>
  );
}

/**
 * **属于某一个视图**的那一段头：子类 chips + Pre-IPO 说明条 + 排序表头。
 *
 * 🔒 横滑版式下它住在**页内**，跟着列表一起位移——子类本就是从该页成员派生的
 * （`deriveSubTabs`），留在外面会出现「列表滑走了、它头上的筛选器还钉在原地、落定再闪一下」。
 * 排序表头必须一起进来（版面顺序是 chips → 表头 → 列表，拆开就串位）；它各页内容相同
 * （只吃全局的 `sortPreset`），故跟着滑不会看出抖动。
 *
 * ⚠️ 已知视觉代价：Favorites / All 两页没有 chips，与有 chips 的页之间横滑时，两页的排序表头
 * 不在同一个 y 上，滑动过程中能看到一次上下错位。替代方案只有「给无 chips 的页留一行空高」，
 * 那是白占一行——本票选择接受错位。
 */
export function MarketListViewHeader({
  testIDPrefix,
  selection,
}: {
  readonly testIDPrefix: string;
  readonly selection: MarketSelectorSelection<MarketListRow>;
}) {
  // 子类只属于有子类的一级 tab；无子类 tab 下 `subTabs` 为空。
  const group =
    MARKET_SELECTOR_SUB_TAB_GROUPS.find(
      (candidate) => candidate === selection.view && selection.subTabs.length > 0,
    ) ?? null;
  return (
    <View>
      {group !== null ? (
        <SubTabs
          testIDPrefix={testIDPrefix}
          group={group}
          subTabs={selection.subTabs}
          activeSubTab={selection.activeSubTab}
        />
      ) : null}
      {selection.view === "tradfi" && selection.activeSubTab === "preipo" ? (
        <PreIpoNote testIDPrefix={testIDPrefix} />
      ) : null}
      <MarketListSortHeader testIDPrefix={testIDPrefix} sortPreset={selection.sortPreset} />
    </View>
  );
}
