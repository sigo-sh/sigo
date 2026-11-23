/**
 * SymbolSelector 数据表格：表头即排序预设 + 行渲染。
 * 列集合按视图切换（`@sigla/market-selector` 的列模板，spec §6）；这里只给每列配文案与宽度权重。
 */
import { useEffect, useRef, type ReactNode } from "react";
import { Trans } from "@lingui/react/macro";
import { useVirtualizer } from "@tanstack/react-virtual";
import BigNumber from "bignumber.js";

import {
  sortColumnOf,
  sortPresetForColumnClick,
  type MarketSelectorColumn,
  type MarketSelectorSelection,
  type MarketSelectorSortPreset,
} from "@sigla/market-selector";
import { ratioToPercent } from "@sigla/shared-kernel";
import { cn } from "@sigla/uikit/lib/utils";

import { MarketMetricCell, SymbolInfoCell } from "./cells";
import type { SelectorRow, SelectorTarget } from "./selectorRows";

interface SymbolTableProps {
  readonly selection: MarketSelectorSelection<SelectorRow>;
  readonly scrollResetKey: string;
  readonly onSortPresetChange: (preset: MarketSelectorSortPreset) => void;
  readonly currentCoin: string | null;
  readonly activeIndex: number;
  readonly onSelect: (target: SelectorTarget) => void;
  readonly onToggleFavorite: (row: SelectorRow) => void;
  readonly onHoverRow: (index: number) => void;
  /** 表体为空时的占位（Favorites 空态与普通无结果文案不同）。 */
  readonly emptyState: ReactNode;
}

interface ColumnSpec {
  readonly label: ReactNode;
  readonly align: "left" | "right";
  readonly widthWeight: number;
}

const COLUMN_SPECS: Readonly<Record<MarketSelectorColumn, ColumnSpec>> = {
  market: { label: <Trans>Market</Trans>, align: "left", widthWeight: 18 },
  lastPrice: { label: <Trans>Last Price</Trans>, align: "right", widthWeight: 8 },
  chance: { label: <Trans>Chance</Trans>, align: "right", widthWeight: 14 },
  change24h: { label: <Trans>24h Change</Trans>, align: "right", widthWeight: 12 },
  funding8h: { label: <Trans>8h Funding</Trans>, align: "right", widthWeight: 7 },
  volume24h: { label: <Trans>24h Volume</Trans>, align: "right", widthWeight: 8 },
  openInterest: { label: <Trans>Open Interest</Trans>, align: "right", widthWeight: 8 },
  marketCap: { label: <Trans>Market Cap</Trans>, align: "right", widthWeight: 10 },
  expiry: { label: <Trans>Expiry</Trans>, align: "right", widthWeight: 8 },
};

/** Outcome 视图的名称格要放下整句问题，权重单独放大。 */
const OUTCOME_MARKET_WEIGHT = 30;

const ROW_HEIGHT = 40;

function widthWeightOf(column: MarketSelectorColumn, selection: SymbolTableProps["selection"]) {
  return column === "market" && selection.view === "outcome"
    ? OUTCOME_MARKET_WEIGHT
    : COLUMN_SPECS[column].widthWeight;
}

function getGridTemplate(selection: SymbolTableProps["selection"]): string {
  const weights = selection.columns.map((column) => widthWeightOf(column, selection));
  const totalWeight = weights.reduce((total, weight) => total + weight, 0);
  return weights
    .map(
      (weight) =>
        // eslint-disable-next-line quote-format-gate/no-bare-tofixed-display, quote-format-gate/no-raw-percent-display -- CSS grid 列宽百分比，必须 canonical 小数点，不是展示数字
        `${ratioToPercent(new BigNumber(weight).div(totalWeight)).toFixed()}%`,
    )
    .join(" ");
}

export function SymbolTable({
  selection,
  scrollResetKey,
  onSortPresetChange,
  currentCoin,
  activeIndex,
  onSelect,
  onToggleFavorite,
  onHoverRow,
  emptyState,
}: SymbolTableProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { rows, columns } = selection;
  const gridTemplate = getGridTemplate(selection);
  // 搜索态按相关度排，表头不可排序、不高亮（spec §4）。
  const sortable = selection.view !== "search";
  const activeColumn = sortable ? sortColumnOf(selection.sortPreset) : null;
  const availablePresets = new Set(selection.sortPresets);

  // react-doctor-disable-next-line react-hooks-js/incompatible-library -- TanStack Virtual 返回不可安全 memo 的函数，本组件不向 memo 子组件透传。
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 5,
  });

  useEffect(() => {
    virtualizer.scrollToOffset(0);
  }, [scrollResetKey, virtualizer]);

  useEffect(() => {
    if (activeIndex >= 0) {
      virtualizer.scrollToIndex(activeIndex, { behavior: "auto" });
    }
  }, [activeIndex, virtualizer]);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <div
        role="row"
        className="text-muted-foreground border-border/30 text-label grid shrink-0 border-b px-3 py-2.5 font-normal"
        style={{ gridTemplateColumns: gridTemplate }}
      >
        {columns.map((column) => {
          const spec = COLUMN_SPECS[column];
          const nextPreset = sortable
            ? sortPresetForColumnClick(column, selection.sortPreset)
            : null;
          // 混排视图没有 OI 预设：点了也只会被回落成 volume，不给点。
          const clickable = nextPreset !== null && availablePresets.has(nextPreset);
          const isActive = column === activeColumn;
          return (
            // eslint-disable-next-line no-restricted-syntax -- 表头格随列宽伸缩、右对齐。Button 最小档固定 h-6.5 与内距，会撑高这一行；不新造尺寸
            <button
              key={column}
              type="button"
              disabled={!clickable}
              onClick={() => {
                if (nextPreset !== null) onSortPresetChange(nextPreset);
              }}
              className={cn(
                "flex items-center gap-0.5 disabled:cursor-default",
                spec.align === "right" ? "justify-end" : "",
                isActive ? "text-foreground" : clickable ? "hover:text-foreground" : "",
              )}
              data-testid={`symbol-th-${column}`}
              data-width-weight={widthWeightOf(column, selection)}
            >
              {spec.label}
              {isActive ? <SortArrow preset={selection.sortPreset} /> : null}
            </button>
          );
        })}
      </div>
      <div ref={scrollRef} className="flex-1 overflow-y-auto" data-testid="symbol-table-body">
        {rows.length === 0 ? (
          <div className="text-muted-foreground text-label flex h-full items-center justify-center px-6 py-12 text-center">
            {emptyState}
          </div>
        ) : null}
        <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
          {virtualizer.getVirtualItems().map((virtualItem) => {
            const row = rows[virtualItem.index];
            if (!row) return null;
            return (
              <SymbolTableRow
                key={row.key}
                row={row}
                index={virtualItem.index}
                start={virtualItem.start}
                size={virtualItem.size}
                columns={columns}
                gridTemplate={gridTemplate}
                showsKindBadge={selection.showsKindBadge}
                isActive={virtualItem.index === activeIndex}
                isCurrent={row.display.target.key === currentCoin}
                onSelect={onSelect}
                onToggleFavorite={onToggleFavorite}
                onHoverRow={onHoverRow}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
}

interface SymbolTableRowProps {
  readonly row: SelectorRow;
  readonly index: number;
  readonly start: number;
  readonly size: number;
  readonly columns: ReadonlyArray<MarketSelectorColumn>;
  readonly gridTemplate: string;
  readonly showsKindBadge: boolean;
  readonly isActive: boolean;
  readonly isCurrent: boolean;
  readonly onSelect: (target: SelectorTarget) => void;
  readonly onToggleFavorite: (row: SelectorRow) => void;
  readonly onHoverRow: (index: number) => void;
}

/**
 * 一行。单独成组件是为了让 React Compiler 编得到它：`SymbolTable` 用了 TanStack Virtual，编译器整个跳过
 * 那个组件，行元素每轮都是新建的。这里只收行对象、原始值与稳定 handler——行对象内容不变时跨轮同一引用
 * （`useSymbolSelector` 的增量缓存，ADR-0151 决策 1），编译器缓存的 JSX 原样交回，单元格子树不重渲；
 * 只有内容变了的那一行重渲。不手写 memo。props 偏多（12 个）是刻意的：全拆成原始值与稳定引用，
 * 收一个聚合对象就会每轮换新、编译器缓存失效。
 */
function SymbolTableRow({
  row,
  index,
  start,
  size,
  columns,
  gridTemplate,
  showsKindBadge,
  isActive,
  isCurrent,
  onSelect,
  onToggleFavorite,
  onHoverRow,
}: SymbolTableRowProps) {
  const selectKey = row.display.target.key;
  return (
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events -- 表格键盘事件由选择器全局统一处理。
    <div
      role="row"
      tabIndex={-1}
      aria-current={isCurrent ? "page" : undefined}
      data-testid={`symbol-row-${selectKey}`}
      onMouseEnter={() => onHoverRow(index)}
      onClick={() => onSelect(row.display.target)}
      className={cn(
        "text-label grid cursor-pointer items-center px-3 leading-none transition-colors",
        // jojo 稿：当前市场 accent/50；键盘游标（hover 经 onMouseEnter 同步成游标）降到 accent/30
        isCurrent ? "bg-fill/50" : isActive ? "bg-fill/30" : "hover:bg-fill/30",
      )}
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        width: "100%",
        height: `${size}px`,
        transform: `translateY(${start}px)`,
        gridTemplateColumns: gridTemplate,
      }}
    >
      {columns.map((column) => (
        <div
          key={column}
          className={cn(
            "min-w-0",
            COLUMN_SPECS[column].align === "right" ? "truncate text-right" : "",
          )}
        >
          {column === "market" ? (
            <SymbolInfoCell
              row={row}
              showsKindBadge={showsKindBadge}
              onToggleFavorite={(event) => {
                event.stopPropagation();
                onToggleFavorite(row);
              }}
            />
          ) : column === "expiry" ? null : (
            <MarketMetricCell value={row.display.cells[column]} />
          )}
        </div>
      ))}
    </div>
  );
}

/** 预设方向：losers 升序（▲），其余降序（▼）。 */
function SortArrow({ preset }: { readonly preset: MarketSelectorSortPreset }) {
  const ascending = preset === "losers";
  return (
    <svg
      width="8"
      height="8"
      viewBox="0 0 8 8"
      fill="none"
      className="text-foreground size-3"
      data-sort-preset={preset}
    >
      <path d={ascending ? "M4 1 L7 6 L1 6 Z" : "M4 7 L1 2 L7 2 Z"} fill="currentColor" />
    </svg>
  );
}
