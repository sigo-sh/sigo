import type { JSX } from "react";
import { useLingui } from "@lingui/react/macro";
import BigNumber from "bignumber.js";

import { cn } from "@sigla/uikit/lib/utils";

import type { OrderBook } from "../model/OrderBook";
import type { ProjectedOrderBookLevel } from "../model/OrderBookDepthProjection";
import { calculateOrderBookHoverHeight } from "../orderBookLayout";
import type {
  MarketConfig,
  OrderBookLevelClick,
  OrderBookSizeUnit,
  OrderBookVariant,
} from "../types";
import { OrderBookRow, type OrderBookRowHover, type OrderBookRowSide } from "./OrderBookRow";

export interface OrderBookListProps {
  readonly market: MarketConfig;
  readonly side: OrderBookRowSide;
  readonly levels: ReadonlyArray<ProjectedOrderBookLevel>;
  readonly showItemLen: number;
  readonly itemHeight: number;
  readonly rowGap: number;
  readonly book: OrderBook;
  readonly unit: OrderBookSizeUnit;
  readonly onLevelClick?: ((intent: OrderBookLevelClick) => void) | undefined;
  /** hover 累计高亮阈值：本侧被 hover 时 = hover 档的 total，否则 null */
  readonly hoveredTotal?: string | null | undefined;
  readonly onRowHover?: OrderBookRowHover | undefined;
  readonly onLeave?: (() => void) | undefined;
  readonly animateLevelChanges?: boolean | undefined;
  readonly variant?: OrderBookVariant | undefined;
}

export function OrderBookList({
  market,
  side,
  levels,
  showItemLen,
  itemHeight,
  rowGap,
  book,
  unit,
  onLevelClick,
  hoveredTotal,
  onRowHover,
  onLeave,
  animateLevelChanges,
  variant = "stack",
}: OrderBookListProps): JSX.Element {
  const { t } = useLingui();
  // 纵向 stack 的固定档位区用空槽锚定 Spread 居中、最优价贴近 Spread，稳定中线与点击目标。
  // 这是刻意偏离官方“只渲染实际档”的布局：删空槽不省空间，只会让薄盘口的 Spread 随档数漂移。
  // 空槽标为 data-empty 且 aria-hidden，对账只数非空行；sideBySide 无 Spread，不适用上述居中理由。
  const emptyCount = Math.max(showItemLen - levels.length, 0);
  const slots: ReadonlyArray<ProjectedOrderBookLevel | null> =
    side === "ask" && variant === "stack"
      ? [...Array.from<null>({ length: emptyCount }).fill(null), ...levels]
      : [...levels, ...Array.from<null>({ length: emptyCount }).fill(null)];

  // 命中行数 = 同侧且 total ≤ 阈值（total 严格递增，恰好圈出「最优价→hover 行」连续块）
  const highlightCount =
    hoveredTotal == null
      ? 0
      : levels.filter((l) => new BigNumber(l.total).isLessThanOrEqualTo(hoveredTotal)).length;
  const highlightHeight = calculateOrderBookHoverHeight(highlightCount, itemHeight, rowGap);

  return (
    // isolate 建立层叠上下文，让下面的 -z-10 高亮块垫在档位行底层（深度条/文字保持鲜明不被蒙灰）
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- onMouseLeave 仅清除 hover 累计预览（纯视觉增强），无交互语义，键盘用户不受影响
    <div
      className="relative isolate flex shrink-0 flex-col"
      data-side={side}
      data-testid="order-book-list"
      role={variant === "sideBySide" ? "group" : undefined}
      aria-label={variant === "sideBySide" ? (side === "bid" ? t`Buy` : t`Sell`) : undefined}
      onMouseLeave={onLeave}
      style={{ gap: `${rowGap}px` }}
    >
      {highlightCount > 0 && (
        // 单 overlay 中性填充块：锚贴价格条端（ask 在底/bid 在顶），高度 = 命中行数 × itemHeight
        <div
          aria-hidden
          data-highlight-height={highlightHeight}
          data-testid="order-book-hover-overlay"
          className={cn(
            "bg-foreground/10 pointer-events-none absolute inset-x-0 -z-10",
            side === "ask" ? "bottom-0" : "top-0",
          )}
          style={{ height: `${highlightHeight}px` }}
        />
      )}
      {slots.map((lvl, i) => (
        <OrderBookRow
          key={`${side}-${i}-${lvl?.px ?? "empty"}`}
          market={market}
          side={side}
          level={lvl}
          itemHeight={itemHeight}
          book={book}
          unit={unit}
          onLevelClick={onLevelClick}
          onRowHover={onRowHover}
          animateLevelChanges={animateLevelChanges}
          variant={variant}
        />
      ))}
    </div>
  );
}
