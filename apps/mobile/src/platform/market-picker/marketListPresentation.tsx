// 市场列表「一份 selection → 怎么画」的那几条规则。两个容器（picker sheet / All markets 页）的每一页
// 与搜索态共用，故住在组件之外：这里没有组件，只有 props 构造、单行渲染、列表换表 key 与空态。
import type { ReactElement } from "react";
import { useLingui } from "@lingui/react/macro";

import type { MarketSelectorSelection } from "@sigla/market-selector";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import { MarketListEmpty } from "../../ui";
import type { MarketListRow as Row } from "./marketListProjection";
import { MarketListRow, type MarketListBadgeInfo, type MarketListRowProps } from "./MarketListRow";
import type { TradeSurfaceTarget } from "./tradeTarget";

/**
 * 两个容器：picker 的原生 sheet、统一搜索 push 进来的 All markets 页（`page`：原生导航栏 + 返回，无搜索框、
 * 无底栏，SIGLA-2080）。原 Markets 底部 tab 整屏（`screen`）随 SIGLA-2081 底栏收口删除。版式相同，差异见 `MarketListRows`。
 */
export type MarketListContainer = "sheet" | "page";

/** 与视图无关的那一束行为与身份；随页一起传下去，避免每页重建闭包。 */
export interface MarketListPageDeps {
  readonly container: MarketListContainer;
  readonly testIDPrefix: string;
  readonly activeTarget: TradeSurfaceTarget | null;
  readonly demand: MarketDataDemand;
  readonly onSelect: (row: Row) => void;
  readonly onToggleFavorite: (row: Row) => void;
  readonly onBadgeInfo: (info: MarketListBadgeInfo | null) => void;
}

function isActiveRow(row: Row, activeTarget: TradeSurfaceTarget | null): boolean {
  if (activeTarget === null) return false;
  const { target } = row.display.selection;
  return activeTarget.kind === target.kind && activeTarget.locator === target.locator;
}

/** 行的呈现档位，全部来自**本页**的 selection（混排徽章 / 未验证标记 / 概率摘要各视图不同）。 */
export type MarketListRowView = Pick<
  MarketListRowProps,
  "isMixedView" | "showsUnverified" | "showsChanceSummary"
>;

export function marketListRowView(selection: MarketSelectorSelection<Row>): MarketListRowView {
  return {
    isMixedView: selection.showsKindBadge,
    showsUnverified: selection.showsStrictToggle || selection.view === "search",
    showsChanceSummary: selection.view === "outcome",
  };
}

/**
 * 一行的渲染。**返回渲染好的元素、不返回组件**——返回组件会让每次渲染都换一个组件类型，整列表重挂。
 *
 * 只收视图档位与 deps、不收整份 selection（ADR-0151 决策 1）：列表的 `renderItem` 闭包因此只随档位
 * 与 deps 换新，某行数据变了它不变——FlashList 的 ViewHolder 按 item / renderItem 身份比较，未变的行
 * （同一行对象，见 `useMarketListRows`）整格跳过，只有变了的那行重渲。
 */
export function renderMarketListRow(
  view: MarketListRowView,
  deps: MarketListPageDeps,
  item: Row,
): ReactElement {
  return (
    <MarketListRow
      {...view}
      testIDPrefix={deps.testIDPrefix}
      demand={deps.demand}
      onPress={deps.onSelect}
      onToggleFavorite={deps.onToggleFavorite}
      onBadgeInfo={deps.onBadgeInfo}
      row={item}
      isSelected={isActiveRow(item, deps.activeTarget)}
    />
  );
}

/**
 * 换一张新表就从顶部开始：FlashList v2 默认开 `maintainVisibleContentPosition`，不换 key 会把上一
 * 张表首个可见行钉在原位（SIGLA-853）。
 *
 * 🔒 **不含一级 tab 这一维**——横滑版式下每页的 view 是定死的，一页一条列表各自保留滚动位置，切页
 * 不再是「同一条列表换数据源」，SIGLA-853 的成因随之消失（两个容器同此，SIGLA-869）。子类 / 排序
 * 预设 / Strict 仍会换表，照旧回顶。搜索态不走这个 key：恒为同一张表，打字不重挂。
 */
export function marketListViewKey(
  selection: MarketSelectorSelection<Row>,
  strict: boolean,
): string {
  return [
    selection.activeSubTab ?? "",
    selection.sortPreset,
    selection.showsStrictToggle ? String(strict) : "",
  ].join("|");
}

/** 空态文案分两档：Favorites 指引去点 ☆，其余就是「没找到」。 */
export function useMarketListEmpty(selection: MarketSelectorSelection<Row>): ReactElement {
  const { t } = useLingui();
  return (
    <MarketListEmpty
      text={
        selection.view === "favorites" ? t`Tap ☆ on any market to add it here` : t`No markets found`
      }
    />
  );
}
