/** `OrderBook` —— 只渲染 HL 服务端已分组的档位。 */
import { useState, type JSX } from "react";

import { cn } from "@sigla/uikit/lib/utils";

import { useElementHeight } from "../hooks/useElementHeight";
import { OrderBook as OrderBookModel } from "../model/OrderBook";
import {
  projectOrderBookDepth,
  type ProjectedOrderBookLevel,
} from "../model/OrderBookDepthProjection";
import {
  calculateOrderBookHeight,
  fitOrderBookStack,
  ORDER_BOOK_LAYOUT,
  ORDER_BOOK_SIDE_BY_SIDE_LEVELS_PER_SIDE,
} from "../orderBookLayout";
import type {
  L2Level,
  MarketConfig,
  OrderBookGroupingControl,
  OrderBookLevelClick,
  OrderBookSizeUnit,
  OrderBookSpreadMetrics,
  OrderBookVariant,
} from "../types";
import { OrderBookHeader } from "./OrderBookHeader";
import { OrderBookList } from "./OrderBookList";
import { OrderBookPriceBar } from "./OrderBookPriceBar";
import type { OrderBookRowHover } from "./OrderBookRow";
import { OrderBookTooltip } from "./OrderBookTooltip";

interface HoverState {
  readonly side: "bid" | "ask";
  readonly px: string;
  readonly rect: { top: number; left: number; right: number };
}

export interface OrderBookProps {
  readonly asks: ReadonlyArray<L2Level>;
  readonly bids: ReadonlyArray<L2Level>;
  readonly market: MarketConfig;
  /** `undefined` = 当前市场不启用距离语义；`null` = 已启用但权威 mid 未就绪。 */
  readonly referenceMid?: string | null | undefined;
  readonly spreadMetrics: OrderBookSpreadMetrics;
  readonly grouping: OrderBookGroupingControl;
  /** 快照已离开实时流超过宽限期：档位照常渲染、照常可点，只淡化——列头不淡。 */
  readonly stale?: boolean;
  readonly sizeUnit: OrderBookSizeUnit;
  readonly onSizeUnitChange: (unit: OrderBookSizeUnit) => void;
  readonly visibleLevelsPerSide?: number | undefined;
  readonly onLevelClick?: ((intent: OrderBookLevelClick) => void) | undefined;
  /** 同价位 Size / Total 变化时整行按侧闪一次（Animate Order Book）；缺省关。 */
  readonly animateLevelChanges?: boolean | undefined;
  readonly variant?: OrderBookVariant | undefined;
}

interface OrderBookContentProps {
  readonly asks: ReadonlyArray<ProjectedOrderBookLevel>;
  readonly bids: ReadonlyArray<ProjectedOrderBookLevel>;
  readonly market: MarketConfig;
  readonly referenceMid?: string | null | undefined;
  readonly spreadMetrics: OrderBookSpreadMetrics;
  readonly grouping: OrderBookGroupingControl;
  readonly stale?: boolean;
  readonly sizeUnit: OrderBookSizeUnit;
  readonly onSizeUnitChange: (unit: OrderBookSizeUnit) => void;
  readonly visibleLevelsPerSide?: number | undefined;
  readonly onLevelClick?: ((intent: OrderBookLevelClick) => void) | undefined;
  readonly animateLevelChanges?: boolean | undefined;
  readonly variant?: OrderBookVariant | undefined;
}

function OrderBookContent({
  asks,
  bids,
  market,
  referenceMid,
  spreadMetrics,
  grouping,
  stale = false,
  sizeUnit,
  onSizeUnitChange,
  visibleLevelsPerSide,
  onLevelClick,
  animateLevelChanges,
  variant = "stack",
}: OrderBookContentProps): JSX.Element {
  const { elementRef, height } = useElementHeight();
  const showItemLen =
    variant === "sideBySide"
      ? ORDER_BOOK_SIDE_BY_SIDE_LEVELS_PER_SIDE
      : (visibleLevelsPerSide ?? fitOrderBookStack(height).showItemLen);
  const { itemHeight, rowGap } = ORDER_BOOK_LAYOUT;
  const visibleBids = bids.slice(0, showItemLen);
  const visibleAsks = asks.slice(0, showItemLen);
  const book = new OrderBookModel({ bids: visibleBids, asks: visibleAsks });
  // HIP-3 抵押币符号解析不到（SIGLA-595）→ 锁 base 单位：不展示 quote 选项、数量列恒 base。
  const supportsQuoteUnit = market.supportsQuoteUnit !== false;
  const displayedSizeUnit: OrderBookSizeUnit = supportsQuoteUnit ? sizeUnit : "base";

  const [hover, setHover] = useState<HoverState | null>(null);
  const hoveredLevel =
    hover === null
      ? null
      : ((hover.side === "bid" ? visibleBids : visibleAsks).find(
          (level) => level.px === hover.px,
        ) ?? null);
  const distanceFromMid =
    hoveredLevel === null || referenceMid === undefined
      ? undefined
      : book.distanceFromMid(hoveredLevel.px, referenceMid);
  const handleRowHover: OrderBookRowHover = (side, px, rect) => {
    setHover({ side, px, rect });
  };
  const { spread, spreadPct } = spreadMetrics;

  if (variant === "sideBySide") {
    return (
      <div className="flex flex-col" data-testid="order-book" data-variant={variant}>
        <OrderBookHeader
          market={market}
          grouping={grouping}
          sizeUnit={displayedSizeUnit}
          onSizeUnitChange={onSizeUnitChange}
          variant={variant}
        />
        <div
          className={cn("grid grid-cols-2 gap-2 px-2", stale && "opacity-60")}
          data-testid="order-book-rows"
        >
          {(["bid", "ask"] as const).map((side) => (
            <OrderBookList
              key={side}
              market={market}
              side={side}
              levels={side === "bid" ? visibleBids : visibleAsks}
              showItemLen={showItemLen}
              itemHeight={itemHeight}
              rowGap={rowGap}
              book={book}
              unit={displayedSizeUnit}
              animateLevelChanges={animateLevelChanges}
              variant={variant}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      className="flex h-full flex-col overflow-hidden"
      data-testid="order-book"
      style={
        visibleLevelsPerSide === undefined
          ? undefined
          : { minHeight: calculateOrderBookHeight(showItemLen) }
      }
    >
      <OrderBookHeader
        market={market}
        grouping={grouping}
        sizeUnit={displayedSizeUnit}
        onSizeUnitChange={onSizeUnitChange}
      />

      <div
        ref={elementRef}
        className={cn(
          "flex flex-1 flex-col overflow-hidden",
          visibleLevelsPerSide !== undefined && "justify-center",
          stale && "opacity-60",
        )}
        data-testid="order-book-rows"
        style={{ gap: `${rowGap}px` }}
      >
        <OrderBookList
          market={market}
          side="ask"
          levels={visibleAsks.slice().reverse()}
          showItemLen={showItemLen}
          itemHeight={itemHeight}
          rowGap={rowGap}
          book={book}
          unit={displayedSizeUnit}
          onLevelClick={onLevelClick}
          hoveredTotal={hover?.side === "ask" ? (hoveredLevel?.total ?? null) : null}
          onRowHover={handleRowHover}
          onLeave={() => setHover(null)}
          animateLevelChanges={animateLevelChanges}
        />

        <OrderBookPriceBar
          formatOfficialPrice={market.formatOfficialPrice}
          formatSpread={market.formatSpread}
          spread={spread}
          spreadPct={spreadPct}
          itemHeight={itemHeight}
        />

        <OrderBookList
          market={market}
          side="bid"
          levels={visibleBids}
          showItemLen={showItemLen}
          itemHeight={itemHeight}
          rowGap={rowGap}
          book={book}
          unit={displayedSizeUnit}
          onLevelClick={onLevelClick}
          hoveredTotal={hover?.side === "bid" ? (hoveredLevel?.total ?? null) : null}
          onRowHover={handleRowHover}
          onLeave={() => setHover(null)}
          animateLevelChanges={animateLevelChanges}
        />
      </div>

      {hover !== null && hoveredLevel !== null && (
        <OrderBookTooltip
          market={market}
          level={hoveredLevel}
          distanceFromMid={distanceFromMid}
          rect={hover.rect}
        />
      )}
    </div>
  );
}

export function OrderBook(props: OrderBookProps): JSX.Element {
  return (
    <OrderBookContent
      {...props}
      bids={projectOrderBookDepth(props.bids)}
      asks={projectOrderBookDepth(props.asks)}
      visibleLevelsPerSide={props.visibleLevelsPerSide}
    />
  );
}
