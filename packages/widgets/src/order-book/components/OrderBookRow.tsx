import { useState, type JSX } from "react";
import BigNumber from "bignumber.js";

import { cn } from "@sigla/uikit/lib/utils";

import type { OrderBook } from "../model/OrderBook";
import type { ProjectedOrderBookLevel } from "../model/OrderBookDepthProjection";
import type {
  MarketConfig,
  OrderBookLevelClick,
  OrderBookLevelColumn,
  OrderBookSizeUnit,
  OrderBookVariant,
} from "../types";

export type OrderBookRowSide = "bid" | "ask";

/** hover 上报：携带侧 + px + 行视口 rect（供 tooltip 定位） */
export type OrderBookRowHover = (
  side: OrderBookRowSide,
  px: string,
  rect: { top: number; left: number; right: number },
) => void;

export interface OrderBookRowProps {
  readonly market: MarketConfig;
  readonly side: OrderBookRowSide;
  readonly level: ProjectedOrderBookLevel | null;
  readonly itemHeight: number;
  readonly book: OrderBook;
  readonly unit: OrderBookSizeUnit;
  readonly onLevelClick?: ((intent: OrderBookLevelClick) => void) | undefined;
  readonly onRowHover?: OrderBookRowHover | undefined;
  /** 同价位展示 Size / Total 变化时整行闪一次（壳按「Animate Order Book」设置注入，缺省关）。 */
  readonly animateLevelChanges?: boolean | undefined;
  readonly variant?: OrderBookVariant | undefined;
}

/**
 * 档位变化 flash 覆盖层（对齐官方 Animate Order Book）：颜色跟侧不跟增减（bid=long / ask=short），
 * 层级在深度条之上、文字按钮之下，不吃事件。
 *
 * 行组件按 px 作 key（见 `OrderBookList`），故本组件生命周期内 px 恒定——价位换槽 = 新实例 = 首帧不闪。
 * 「上一帧值」走 React 官方的 render 期比对模式（无 effect / 定时器）；每次变化递增 key 重挂层，
 * CSS 动画从头播一次。单位切换引起的展示串变化不算档位变化。
 */
function OrderBookRowFlash({
  side,
  unit,
  values,
}: {
  readonly side: OrderBookRowSide;
  readonly unit: OrderBookSizeUnit;
  readonly values: string;
}): JSX.Element | null {
  const [previous, setPrevious] = useState({ unit, values });
  const [flashCount, setFlashCount] = useState(0);
  if (previous.unit !== unit || previous.values !== values) {
    setPrevious({ unit, values });
    if (previous.unit === unit) setFlashCount(flashCount + 1);
  }

  if (flashCount === 0) return null;
  return (
    <span
      key={flashCount}
      aria-hidden
      data-testid="order-book-flash"
      className={cn(
        "order-book-flash pointer-events-none absolute inset-0 motion-reduce:hidden",
        side === "bid" ? "bg-long/35" : "bg-short/35",
      )}
    />
  );
}

export function OrderBookRow({
  market,
  side,
  level,
  itemHeight,
  book,
  unit,
  onLevelClick,
  onRowHover,
  animateLevelChanges = false,
  variant = "stack",
}: OrderBookRowProps): JSX.Element {
  const tint = side === "bid" ? "text-long" : "text-short";
  const barColor = side === "bid" ? "bg-long/15" : "bg-short/15";
  const isSideBySide = variant === "sideBySide";

  if (level === null) {
    return (
      <div
        data-side={side}
        data-testid="order-book-row"
        data-empty="true"
        aria-hidden
        style={{ height: `${itemHeight}px` }}
        className="px-2"
      />
    );
  }

  const { px, sz, total, totalQuote } = level;
  const ratio = book.depthRatioOf(total).toNumber();

  const displaySz =
    unit === "base"
      ? market.formatSize(sz)
      : market.formatOrderBookQuoteValue(new BigNumber(px).multipliedBy(sz));
  const displayTotal =
    unit === "base"
      ? market.formatSize(total)
      : market.formatOrderBookQuoteValue(new BigNumber(totalQuote));

  const cells: ReadonlyArray<{
    readonly column: OrderBookLevelColumn;
    readonly value: string;
    readonly className: string;
  }> = [
    // 列宽按稿 20% / 40% / 40%。面板最窄 250px 时价格列只剩 ~47px，长价格（kPEPE 8 位 ~58px）
    // 会溢出进 Size 列左侧空白：Size / Total 按钮只占自身文字宽（justify-self-end），
    // 溢出的价格文字仍归价格按钮命中，不会误触成点数量。
    {
      column: "price",
      value: market.formatOfficialPrice(px),
      className: cn("text-left whitespace-nowrap", tint),
    },
    { column: "size", value: displaySz, className: "text-foreground justify-self-end text-right" },
    {
      column: "total",
      value: displayTotal,
      className: "text-foreground justify-self-end text-right",
    },
  ];
  const displayedCells: typeof cells = isSideBySide
    ? side === "bid"
      ? [
          { column: "total", value: displayTotal, className: "text-foreground" },
          {
            column: "price",
            value: market.formatOfficialPrice(px),
            className: cn("justify-end text-right", tint),
          },
        ]
      : [
          { column: "price", value: market.formatOfficialPrice(px), className: tint },
          {
            column: "total",
            value: displayTotal,
            className: "text-foreground justify-end text-right",
          },
        ]
    : cells;

  return (
    <div
      onMouseEnter={
        isSideBySide
          ? undefined
          : (e) => {
              const r = e.currentTarget.getBoundingClientRect();
              onRowHover?.(side, px, { top: r.top, left: r.left, right: r.right });
            }
      }
      data-side={side}
      data-testid="order-book-row"
      style={{ height: `${itemHeight}px` }}
      className={cn(
        "text-label relative grid w-full font-mono leading-none tabular-nums",
        isSideBySide ? "grid-cols-2 gap-2" : "grid-cols-[20%_40%_40%] px-2",
        !isSideBySide && onLevelClick !== undefined && "hover:bg-foreground/5",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-0",
          isSideBySide && side === "bid" ? "right-0" : "left-0",
          barColor,
        )}
        data-depth-ratio={ratio.toFixed(2)}
        style={{ width: `${ratio.toFixed(2)}%` }}
      />
      {animateLevelChanges && (
        <OrderBookRowFlash side={side} unit={unit} values={`${displaySz}|${displayTotal}`} />
      )}
      {level.hasMarker === true && (
        <span
          aria-hidden
          className="bg-foreground pointer-events-none absolute top-1/2 left-1 z-10 size-1 -translate-y-1/2 rounded-full"
          data-testid="order-book-level-marker"
        />
      )}
      {displayedCells.map(({ column, value, className }) =>
        // 无 handler = 壳判定盘口只读（如 compact 布局下单表单不同屏）：渲染纯文本，不给「可点但无效」的 button
        isSideBySide || onLevelClick === undefined ? (
          <span
            key={column}
            data-testid={`order-book-${column}`}
            className={cn(
              "relative",
              isSideBySide ? "flex items-center" : "self-center",
              className,
            )}
          >
            {value}
          </span>
        ) : (
          // eslint-disable-next-line no-restricted-syntax -- 盘口单元格要 self-stretch 贴着行网格。Button 的固定高度和 hover 底色会撑破或盖住盘口行；不新造尺寸
          <button
            key={column}
            type="button"
            aria-label={`${side} ${column} ${value}`}
            data-testid={`order-book-${column}`}
            className={cn(
              "relative self-stretch focus:outline-none focus-visible:ring-1",
              className,
            )}
            onClick={() => {
              onLevelClick({ level: { px, sz, total, totalQuote }, side, column, unit });
            }}
          >
            {value}
          </button>
        ),
      )}
    </div>
  );
}
