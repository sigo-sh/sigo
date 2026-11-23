// 统一市场列表的「一条列表」——容器的差异**只收在这一处**：页身与搜索结果都经它出列表原语。
//   - `sheet`：`SheetFlashList`（原生 sheet 滚动门，列表到顶下拉接力关 sheet；横滑时只有眼前那一条登记）；
//   - `page`：All markets push 页，裸 `FlashList`（无底栏）。
// 横滑、页头、搜索态让位这些版式规则两个容器完全相同，住在 `MarketList` / `MarketListPage`。
import { useLingui } from "@lingui/react/macro";

import type { MarketSelectorSelection } from "@sigla/market-selector";

import { FlashList, SheetFlashList } from "../../ui";
import {
  marketListRowView,
  renderMarketListRow,
  useMarketListEmpty,
  type MarketListPageDeps,
} from "./marketListPresentation";
import type { MarketListRow as Row } from "./marketListProjection";
import { MarketListSkeleton } from "./MarketListRow";

interface MarketListRowsProps {
  /**
   * 本列表此刻是不是用户眼前那一条（横滑选中页 / 搜索结果）。横滑时选中页 ±1 同时在场，屏级单槽只准它认领：
   * sheet 容器的原生 scrollable（下拉关闭交接给眼前那条列表）。
   */
  readonly isActive: boolean;
  /** 数据还在加载且本视图一行都没有 ⇒ 骨架；加载中已有行就照常画，不闪骨架。 */
  readonly isLoading: boolean;
  readonly selection: MarketSelectorSelection<Row>;
  readonly deps: MarketListPageDeps;
}

export function MarketListRows({ isLoading, ...props }: MarketListRowsProps) {
  const { t } = useLingui();
  if (isLoading && props.selection.rows.length === 0)
    return <MarketListSkeleton label={t`Loading markets…`} />;
  if (props.deps.container === "sheet") return <SheetRows {...props} />;
  return <PageRows {...props} />;
}

type RowsProps = Omit<MarketListRowsProps, "isLoading">;

function SheetRows({ isActive, selection, deps }: RowsProps) {
  const empty = useMarketListEmpty(selection);
  // 档位拆成原始值再进 renderItem 闭包：闭包 selection 本身会让任一行变化都换新 renderItem（见 renderMarketListRow）。
  const { isMixedView, showsUnverified, showsChanceSummary } = marketListRowView(selection);
  return (
    <SheetFlashList
      sheetScrollable={isActive}
      testID={`${deps.testIDPrefix}-results`}
      data={selection.rows}
      keyExtractor={rowKey}
      getItemType={rowType}
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
      ListEmptyComponent={empty}
      renderItem={({ item }) =>
        renderMarketListRow({ isMixedView, showsUnverified, showsChanceSummary }, deps, item)
      }
    />
  );
}

/** push 页（All markets）：无底栏，裸 `FlashList`。 */
function PageRows({ selection, deps }: RowsProps) {
  const empty = useMarketListEmpty(selection);
  const { isMixedView, showsUnverified, showsChanceSummary } = marketListRowView(selection);
  return (
    <FlashList
      testID={`${deps.testIDPrefix}-results`}
      data={selection.rows}
      keyExtractor={rowKey}
      getItemType={rowType}
      maintainVisibleContentPosition={{ disabled: true }}
      ListEmptyComponent={empty}
      renderItem={({ item }) =>
        renderMarketListRow({ isMixedView, showsUnverified, showsChanceSummary }, deps, item)
      }
    />
  );
}

function rowKey(row: Row): string {
  return row.key;
}

/** perp / spot / outcome 三种行结构与高度各异，按 kind 分回收池，免得回收时整格重排。 */
function rowType(row: Row): Row["kind"] {
  return row.kind;
}
