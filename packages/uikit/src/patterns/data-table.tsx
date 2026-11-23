import * as React from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown } from "lucide-react";

import { useIsMobile } from "@sigla/uikit/hooks/use-mobile";
import { cn } from "@sigla/uikit/lib/utils";

interface DataTableColumn<T> {
  id: string;
  header: React.ReactNode;
  cell: (row: T, rowIndex: number) => React.ReactNode;
  /**
   * 卡片布局里该列的标签。缺省回退 `header`——但 `header` 若是**交互型表头**（Close All / Cancel All
   * 这类批量动作按钮），回退会把它在每张卡里复制一份。这类列必须显式给 `mobileHeader`（纯文本或 `""`）。
   */
  mobileHeader?: React.ReactNode;
  /** 可折叠卡片：折叠态也露出的关键列（缺省取前 3 个普通列） */
  cardSummary?: boolean;
  /** 固定列：桌面态首 / 末列横滚时钉住；卡片态上提到卡片头部横排 */
  sticky?: boolean;
  /** 仅卡片态上提到卡片头部（身份列：交易者 / 市场）；桌面表格里仍是普通列，不钉住、不改表头语义 */
  cardHeader?: boolean;
  /** 表头 `<th>` 的附加属性（排序列的 `aria-sort` / `onClick` 走这里） */
  headerProps?: React.ThHTMLAttributes<HTMLTableCellElement>;
  /** 单元格 `<td>` 的附加属性（`data-testid`、按行着色的 className 等）；卡片态落在 `<dd>` 上 */
  cellProps?: (row: T, rowIndex: number) => DataTableCellProps;
  /** 数字列：表头与单元格右对齐、`font-mono`（Inter + tnum） */
  numeric?: boolean;
  /** 列宽等布局类，同时作用于表头与单元格 */
  className?: string;
}

/** `<td>` 属性 + `data-*`（testid 等）；TS 的 `TdHTMLAttributes` 不含 `data-*`，弱类型检查会拒绝纯 data 对象 */
type DataTableCellProps = React.TdHTMLAttributes<HTMLTableCellElement> & {
  readonly [K in `data-${string}`]?: string | undefined;
};

type DataTableRowElement = HTMLTableRowElement | HTMLDListElement;
type DataTableRowProps = React.HTMLAttributes<DataTableRowElement> & {
  readonly [K in `data-${string}`]?: string | number | undefined;
};

interface DataTableCardCollapse {
  isExpanded: (rowKey: React.Key) => boolean;
  onToggle: (rowKey: React.Key) => void;
  expandLabel: string;
  collapseLabel: string;
}

interface DataTableVirtualize {
  /** 行高估值（px），行实测后自动校正 */
  estimateRowHeight?: number;
  overscan?: number;
  /** 变化时滚回顶部（面板 / tab 重新打开） */
  resetKey?: unknown;
}

interface DataTableProps<T> extends Omit<React.ComponentProps<"table">, "children"> {
  columns: readonly DataTableColumn<T>[];
  data: readonly T[];
  getRowKey: (row: T, rowIndex: number) => React.Key;
  /** `dense`：盘口 / 成交 / 交易页密集表（`--row-dense` + `caption`）；缺省：列表页（`--row` + `body`） */
  density?: "default" | "dense" | undefined;
  /** 首末列外边距：`page` 贴 `--page-x`（Index 模板铺满页面），缺省 `panel` 贴 `--panel-p` */
  inset?: "panel" | "page" | undefined;
  /** 表头吸顶（宿主是滚动容器时） */
  stickyHeader?: boolean | undefined;
  /** data 为空时占满整行的内容（一般是 EmptyState） */
  emptyState?: React.ReactNode;
  /** 行的附加属性（`data-*`、点击整行等）；桌面态落在 `<tr>`、卡片态落在 `<dl>` */
  getRowProps?: ((row: T, rowIndex: number) => DataTableRowProps) | undefined;
  /**
   * 表格 / 卡片分支：`auto`（缺省）跟全局 `useIsMobile`（<768px）；`card` / `table` 由宿主按自己的断点强制。
   */
  layout?: "auto" | "table" | "card" | undefined;
  /** 卡片每行的列数（1–10，默认 1：标签 / 值左右排列） */
  cardColumns?: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | undefined;
  /** 卡片折叠：传入后卡片默认只露 summary 列 + chevron；展开键用行 key（排序后稳定） */
  cardCollapse?: DataTableCardCollapse | undefined;
  /** 卡片底部（折叠时不露），渲染在列之后 */
  cardFooter?: ((row: T, rowIndex: number) => React.ReactNode) | undefined;
  /** 表格 / 卡片列表之后（分页器、加载更多） */
  footer?: React.ReactNode;
  /** 滚动容器（横滚 + 虚拟化时的竖滚）的 className / ref */
  containerClassName?: string | undefined;
  containerRef?: React.Ref<HTMLDivElement> | undefined;
  /** 行附加 className（按行状态着色） */
  rowClassName?: (string | ((row: T, rowIndex: number) => string)) | undefined;
  /** 表头行附加 className */
  headerRowClassName?: string | undefined;
  /** 行虚拟化（长列表）：滚动容器自身竖滚，容器需有定高 / `max-h`；仅桌面表格态生效 */
  virtualize?: (DataTableVirtualize | true) | undefined;
}

const INSET = {
  panel: "[&_tr>*:first-child]:pl-panel-p [&_tr>*:last-child]:pr-panel-p",
  page: "[&_tr>*:first-child]:pl-page-x [&_tr>*:last-child]:pr-page-x",
} as const;

// Tailwind 静态扫描，不能字符串拼接
const GRID_COLS: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-3",
  4: "grid-cols-4",
  5: "grid-cols-5",
  6: "grid-cols-6",
  7: "grid-cols-7",
  8: "grid-cols-8",
  9: "grid-cols-9",
  10: "grid-cols-10",
};
const COL_SPAN: Record<number, string> = {
  1: "col-span-1",
  2: "col-span-2",
  3: "col-span-3",
  4: "col-span-4",
  5: "col-span-5",
  6: "col-span-6",
  7: "col-span-7",
  8: "col-span-8",
  9: "col-span-9",
  10: "col-span-10",
};

/** 折叠卡片默认露出的普通列数（官方 Positions / Open Orders 都是 3 个关键字段） */
const DEFAULT_CARD_SUMMARY_COUNT = 3;

/**
 * 固定列：`<th>` 钉在首 / 末位，底色不透明；行悬停只叠 background-image（`--fill-3` 是半透明 fill，
 * 底色须保持不透明，固定列才不会透出横滚到下面的内容）。
 */
const PIN_COLS =
  "[&_tr_th]:sticky [&_tr_th]:z-1 [&_tr_th]:bg-inherit [&_tbody_tr_th]:bg-card [&_tr_th:first-child]:left-0 [&_tr_th:last-child]:right-0 [@media(hover:hover)]:hover:[&_tbody_tr:hover_th]:bg-[linear-gradient(var(--fill-3),var(--fill-3))]";

interface DataTableSortButtonProps extends Omit<React.ComponentProps<"button">, "type"> {
  /** 当前排序方向；`null` = 该列未参与排序（显示中性图标） */
  direction: "asc" | "desc" | null;
  /** 表头对齐：数字列 `end` */
  align?: "start" | "end" | undefined;
}

/** 排序列的 `aria-sort`：宿主持有 `{ key, direction }`，非当前排序列恒为 `none`。 */
export function dataTableAriaSort<K extends string>(
  sort: { readonly key: K; readonly direction: "asc" | "desc" },
  key: K,
): "ascending" | "descending" | "none" {
  if (sort.key !== key) return "none";
  return sort.direction === "asc" ? "ascending" : "descending";
}

/**
 * 排序表头按钮：放进列的 `header`，列的 `headerProps` 写 `aria-sort`。宿主拥有排序状态，
 * 这里只负责外观（`caption` muted、激活转前景）与方向图标（`data-sort-direction`）。
 */
function DataTableSortButton({
  direction,
  align = "start",
  className,
  children,
  ...props
}: DataTableSortButtonProps) {
  const Icon = direction === "asc" ? ArrowUp : direction === "desc" ? ArrowDown : ArrowUpDown;
  return (
    <button
      type="button"
      data-slot="data-table-sort-button"
      className={cn(
        "hover:text-foreground focus-visible:ring-ring/50 rounded-control inline-flex cursor-pointer items-center gap-0.5 outline-none focus-visible:ring-3",
        align === "end" && "justify-end",
        direction === null ? "text-muted-foreground" : "text-foreground",
        className,
      )}
      {...props}
    >
      {children}
      <Icon
        aria-hidden="true"
        data-sort-direction={direction ?? "none"}
        className={cn("size-3", direction === null && "opacity-50")}
      />
    </button>
  );
}

function assignRef<E>(ref: React.Ref<E> | undefined, node: E | null) {
  if (typeof ref === "function") ref(node);
  else if (ref) ref.current = node;
}

/**
 * 数据表统一外观（ADR-0223 决策 6）：表头 `caption` muted、行高 `--row` / `--row-dense`、
 * 行间 `--hair`、悬停 `--fill-3`、数字列右对齐 `font-mono`。
 *
 * 一份实现覆盖桌面表格、窄屏卡片（含可折叠）、固定列、行虚拟化；排序由宿主经 `headerProps` 接入。
 */
function DataTable<T>({
  columns,
  data,
  getRowKey,
  density = "default",
  inset = "panel",
  stickyHeader = false,
  emptyState,
  getRowProps,
  layout = "auto",
  cardColumns = 1,
  cardCollapse,
  cardFooter,
  footer,
  containerClassName,
  containerRef,
  rowClassName,
  headerRowClassName,
  virtualize,
  className,
  ...props
}: DataTableProps<T>) {
  const isMobile = useIsMobile();
  const isCard = layout === "card" || (layout === "auto" && isMobile);

  if (isCard) {
    return (
      <div ref={containerRef} className={containerClassName}>
        <DataTableCards
          columns={columns}
          data={data}
          getRowKey={getRowKey}
          emptyState={emptyState}
          getRowProps={getRowProps}
          cardColumns={cardColumns}
          cardCollapse={cardCollapse}
          cardFooter={cardFooter}
          rowClassName={rowClassName}
          className={className}
        />
        {footer}
      </div>
    );
  }

  return (
    <DataTableGrid
      columns={columns}
      data={data}
      getRowKey={getRowKey}
      density={density}
      inset={inset}
      stickyHeader={stickyHeader}
      emptyState={emptyState}
      getRowProps={getRowProps}
      footer={footer}
      containerClassName={containerClassName}
      containerRef={containerRef}
      rowClassName={rowClassName}
      headerRowClassName={headerRowClassName}
      virtualize={virtualize}
      className={className}
      {...props}
    />
  );
}

function resolveRowClassName<T>(
  rowClassName: DataTableProps<T>["rowClassName"],
  row: T,
  rowIndex: number,
) {
  return typeof rowClassName === "function" ? rowClassName(row, rowIndex) : rowClassName;
}

type GridProps<T> = Omit<
  DataTableProps<T>,
  "layout" | "cardColumns" | "cardCollapse" | "cardFooter"
>;

function DataTableGrid<T>({
  columns,
  data,
  getRowKey,
  density = "default",
  inset = "panel",
  stickyHeader = false,
  emptyState,
  getRowProps,
  footer,
  containerClassName,
  containerRef,
  rowClassName,
  headerRowClassName,
  virtualize,
  className,
  ...props
}: GridProps<T>) {
  const dense = density === "dense";
  const hasSticky = columns.some((col) => col.sticky);
  const parentRef = React.useRef<HTMLDivElement | null>(null);
  const setContainerRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      parentRef.current = node;
      assignRef(containerRef, node);
    },
    [containerRef],
  );

  const virtualOptions = virtualize === undefined || virtualize === true ? {} : virtualize;
  const virtualized = virtualize !== undefined;
  // react-hooks-js/incompatible-library：TanStack Virtual 返回不可安全 memo 的函数，本组件不向 memo 子组件透传。
  // eslint-disable-next-line react-hooks/incompatible-library -- 同上
  const virtualizer = useVirtualizer({
    count: virtualized ? data.length : 0,
    getScrollElement: () => parentRef.current,
    estimateSize: () => virtualOptions.estimateRowHeight ?? (dense ? 28 : 36),
    overscan: virtualOptions.overscan ?? 5,
  });
  const resetKey = virtualOptions.resetKey;
  React.useEffect(() => {
    if (!virtualized) return;
    if (parentRef.current) parentRef.current.scrollTop = 0;
  }, [virtualized, resetKey]);

  const virtualRows = virtualized ? virtualizer.getVirtualItems() : [];
  const firstVirtual = virtualRows[0];
  const lastVirtual = virtualRows[virtualRows.length - 1];
  const paddingTop = firstVirtual ? firstVirtual.start : 0;
  const paddingBottom =
    firstVirtual && lastVirtual ? virtualizer.getTotalSize() - lastVirtual.end : 0;

  const renderRow = (row: T, rowIndex: number, measure?: (el: Element | null) => void) => {
    const rowProps = getRowProps?.(row, rowIndex) as React.ComponentProps<"tr"> | undefined;
    return (
      <tr
        key={getRowKey(row, rowIndex)}
        {...rowProps}
        {...(measure ? { ref: measure, "data-index": rowIndex } : {})}
        className={cn(
          dense ? "h-row-dense" : "h-row",
          "border-hair [@media(hover:hover)]:hover:bg-fill-3 border-b transition-colors last:border-b-0",
          resolveRowClassName(rowClassName, row, rowIndex),
          rowProps?.className,
        )}
      >
        {columns.map((col) => {
          const cellProps = col.cellProps?.(row, rowIndex);
          const Tag = hasSticky && col.sticky ? "th" : "td";
          return (
            <Tag
              key={col.id}
              {...cellProps}
              className={cn(
                "px-2 whitespace-nowrap",
                col.numeric && "text-right font-mono",
                col.className,
                cellProps?.className,
              )}
            >
              {col.cell(row, rowIndex)}
            </Tag>
          );
        })}
      </tr>
    );
  };

  return (
    <div
      ref={setContainerRef}
      data-slot="data-table-container"
      className={cn(
        "no-scrollbar max-w-full overflow-x-auto",
        virtualized && "max-h-full overflow-y-auto",
        containerClassName,
      )}
    >
      <table
        data-slot="data-table"
        data-density={density}
        className={cn(
          "w-full border-collapse text-left",
          dense ? "text-caption" : "text-body",
          INSET[inset],
          (stickyHeader || virtualized) &&
            "[&_thead_tr]:sticky [&_thead_tr]:top-0 [&_thead_tr]:z-2",
          hasSticky && PIN_COLS,
          className,
        )}
        {...props}
      >
        <thead className={cn((stickyHeader || virtualized) && "bg-card")}>
          <tr className={cn("border-border h-row-dense border-b", headerRowClassName)}>
            {columns.map((col) => {
              const Tag = hasSticky && !col.sticky ? "td" : "th";
              const headerProps = col.headerProps;
              return (
                <Tag
                  key={col.id}
                  scope={Tag === "th" ? "col" : undefined}
                  {...headerProps}
                  className={cn(
                    "text-caption text-muted-foreground px-2 font-normal whitespace-nowrap",
                    col.numeric && "text-right",
                    col.className,
                    headerProps?.className,
                  )}
                >
                  {col.header}
                </Tag>
              );
            })}
          </tr>
        </thead>
        <tbody className="text-foreground">
          {data.length === 0 && emptyState !== undefined && (
            <tr>
              <td colSpan={columns.length}>{emptyState}</td>
            </tr>
          )}
          {virtualized ? (
            <>
              {paddingTop > 0 && (
                <tr>
                  <td style={{ height: paddingTop }} colSpan={columns.length} />
                </tr>
              )}
              {virtualRows.map((vr) => {
                const row = data[vr.index];
                return row === undefined
                  ? null
                  : renderRow(row, vr.index, virtualizer.measureElement);
              })}
              {paddingBottom > 0 && (
                <tr>
                  <td style={{ height: paddingBottom }} colSpan={columns.length} />
                </tr>
              )}
            </>
          ) : (
            data.map((row, rowIndex) => renderRow(row, rowIndex))
          )}
        </tbody>
      </table>
      {footer}
    </div>
  );
}

type CardsProps<T> = Pick<
  DataTableProps<T>,
  | "columns"
  | "data"
  | "getRowKey"
  | "emptyState"
  | "getRowProps"
  | "cardCollapse"
  | "cardFooter"
  | "rowClassName"
  | "className"
> & { cardColumns: NonNullable<DataTableProps<T>["cardColumns"]> };

/** 窄屏卡片列表：每行一个 `<dl>`，普通列 `标签: 值`，固定列上提到卡片头部横排 */
function DataTableCards<T>({
  columns,
  data,
  getRowKey,
  emptyState,
  getRowProps,
  cardColumns,
  cardCollapse,
  cardFooter,
  rowClassName,
  className,
}: CardsProps<T>) {
  const stickyColumns = columns.filter((c) => c.sticky || c.cardHeader);
  const normalColumns = columns.filter((c) => !c.sticky && !c.cardHeader);
  const flagged = normalColumns.filter((c) => c.cardSummary);
  const summary = new Set(
    flagged.length > 0 ? flagged : normalColumns.slice(0, DEFAULT_CARD_SUMMARY_COUNT),
  );
  const single = cardColumns === 1;

  return (
    <div
      data-slot="data-table-cards"
      className={cn("divide-border text-body divide-y empty:hidden", className)}
    >
      {data.length === 0 && emptyState}
      {data.map((row, rowIndex) => {
        const rowKey = getRowKey(row, rowIndex);
        const expanded = cardCollapse ? cardCollapse.isExpanded(rowKey) : true;
        const rowProps = getRowProps?.(row, rowIndex);
        return (
          <dl
            key={`card-${rowIndex}-${rowKey}`}
            {...(rowProps as React.HTMLAttributes<HTMLDListElement>)}
            className={cn(
              "grid gap-x-1 py-3",
              GRID_COLS[cardColumns],
              resolveRowClassName(rowClassName, row, rowIndex),
              rowProps?.className,
            )}
          >
            {stickyColumns.length > 0 && (
              <div className={cn("mb-2 flex justify-between empty:hidden", COL_SPAN[cardColumns])}>
                {stickyColumns.map((col, i) => {
                  const cellProps = col.cellProps?.(row, rowIndex);
                  return (
                    <div key={col.id} className={i === 0 ? "text-left" : "text-right"}>
                      <dd {...cellProps}>{col.cell(row, rowIndex)}</dd>
                    </div>
                  );
                })}
              </div>
            )}
            {normalColumns.map((col) => {
              if (!expanded && !summary.has(col)) return null;
              const cellProps = col.cellProps?.(row, rowIndex);
              return (
                <div
                  key={col.id}
                  className={cn("py-1", single && "flex items-center justify-between")}
                >
                  <dt className="text-label text-muted-foreground empty:hidden">
                    {col.mobileHeader ?? col.header}
                  </dt>
                  <dd {...cellProps}>{col.cell(row, rowIndex)}</dd>
                </div>
              );
            })}
            {cardCollapse && (
              <div className={cn("flex justify-center", COL_SPAN[cardColumns])}>
                <button
                  type="button"
                  className="text-muted-foreground hover:text-foreground flex min-h-6 min-w-6 items-center justify-center"
                  aria-expanded={expanded}
                  aria-label={expanded ? cardCollapse.collapseLabel : cardCollapse.expandLabel}
                  onClick={() => cardCollapse.onToggle(rowKey)}
                >
                  <ChevronDown
                    className={cn("size-4 transition-transform", expanded && "rotate-180")}
                  />
                </button>
              </div>
            )}
            {cardFooter && expanded && (
              <div className={cn("empty:hidden", COL_SPAN[cardColumns])}>
                {cardFooter(row, rowIndex)}
              </div>
            )}
          </dl>
        );
      })}
    </div>
  );
}

export { DataTable, DataTableSortButton };
export type {
  DataTableCardCollapse,
  DataTableCellProps,
  DataTableColumn,
  DataTableProps,
  DataTableRowElement,
  DataTableRowProps,
  DataTableSortButtonProps,
  DataTableVirtualize,
};
