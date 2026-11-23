// 统一市场列表的**单页**：一页 = 一个一级 tab，自带一条虚拟化列表。两个容器（picker sheet / All markets
// 页）同一个页，只有页内列表原语不同（`MarketListRows`）。
//
// 横滑版式下同时有 ±1 共三页在场（`SwipePager`），故成员 / 顺序 / 列模板必须按页各算一次——
// 行数据是所有页共享的同一份快照，按页跑的只有过滤与排序（`selectMarketsForTab`）。非当前页冻结
// （ADR-0151 决策 3）：邻页在屏外，看不出新旧，保留上次的结果供横滑直接画；横滑落定成为当前页时重算一次。
//
// 一页 = 子类 chips + 排序表头 + 列表，**整段一起随横滑位移**（`MarketListViewHeader`）——子类本就
// 是从该页成员派生的，留在外面会出现「列表滑走了、它头上的筛选器还钉在原地」。
//
// 留在页外的只有：搜索框（sheet）、一级 tab 行、以及长按 dex 徽章弹的说明条（那是一次点击触发的临时浮层，
// 不属于任何一页）。
import { useState } from "react";
import { View } from "react-native";

import type { MarketSelectorMainTab } from "@sigla/market-selector";

import { MarketListViewHeader } from "./MarketListControls";
import { marketListViewKey, type MarketListPageDeps } from "./marketListPresentation";
import { MarketListRows } from "./MarketListRows";
import { createTabSelectionCache, type MarketListState } from "./useMarketList";

export function MarketListPage({
  state,
  tab,
  deps,
}: {
  readonly state: MarketListState;
  readonly tab: MarketSelectorMainTab;
  readonly deps: MarketListPageDeps;
}) {
  const [selectionCache] = useState(createTabSelectionCache);
  const isCurrent = tab === state.mainTab;
  const selection = selectionCache.select(state, tab, !isCurrent);
  return (
    <View className="flex-1">
      <MarketListViewHeader testIDPrefix={deps.testIDPrefix} selection={selection} />
      <MarketListRows
        key={marketListViewKey(selection, state.strict)}
        isActive={isCurrent}
        isLoading={state.isLoading}
        selection={selection}
        deps={deps}
      />
    </View>
  );
}
