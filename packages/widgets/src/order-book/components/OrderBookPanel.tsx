import { useState, type JSX, type ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import type { MarketPanelLayout } from "@sigla/trade-settings";
import { cn } from "@sigla/uikit";
import { FlatTabsList } from "@sigla/uikit/ui/flat";
import { Tabs, TabsContent, TabsTrigger } from "@sigla/uikit/ui/tabs";

import { useElementHeight } from "../hooks/useElementHeight";
import {
  calculateLargeOrderBookLevels,
  calculateStackedOrderBookLevels,
  calculateStackedOrderBookPaneHeight,
  ORDER_BOOK_LARGE_PANE_HEADER_HEIGHT,
  ORDER_BOOK_STACKED_PANE_HEADER_HEIGHT,
} from "../orderBookLayout";
import type {
  L2Level,
  MarketConfig,
  OrderBookGroupingControl,
  OrderBookLevelClick,
  OrderBookPaneTab,
  OrderBookSizeUnit,
  OrderBookSpreadMetrics,
  RecentTrade,
  RecentTradesStatus,
  RecentTradeTraderLinks,
} from "../types";
import { MarketPanelLayoutMenu } from "./MarketPanelLayoutMenu";
import { OrderBook } from "./OrderBook";
import { RecentTradesList } from "./RecentTradesList";

/** Stacked / Large 由行情槽高度定档；Tab 不预计算，交给 OrderBook 按档位区实测高度铺满。 */
function resolveVisibleLevelsPerSide(
  layout: MarketPanelLayout,
  availableHeight: number | undefined,
): number | undefined {
  if (layout === "stacked") return calculateStackedOrderBookLevels(availableHeight);
  if (layout === "large") return calculateLargeOrderBookLevels(availableHeight);
  return undefined;
}

/** 市场区页签：按内容宽（不 flex-1 撑满）、左右 8px（SIGLA-2319）。 */
const PANE_TAB_CLASS = "flex-none px-2";
export type OrderBookPanelProps = {
  readonly asks: ReadonlyArray<L2Level>;
  readonly bids: ReadonlyArray<L2Level>;
  readonly market: MarketConfig;
  readonly referenceMid?: string | null | undefined;
  readonly spreadMetrics: OrderBookSpreadMetrics;
  readonly grouping: OrderBookGroupingControl;
  /** 快照已离开实时流超过宽限期：档位照常渲染、照常可点，只淡化提示它不是实时的。 */
  readonly stale?: boolean;
  readonly sizeUnit: OrderBookSizeUnit;
  readonly onSizeUnitChange: (unit: OrderBookSizeUnit) => void;
  readonly trades: ReadonlyArray<RecentTrade>;
  readonly getExplorerTxUrl: (txHash: string) => string;
  /** 不传则内嵌成交行保持不可点。 */
  readonly traderLinks?: RecentTradeTraderLinks;
  readonly layout: MarketPanelLayout;
  readonly onLayoutChange: (layout: MarketPanelLayout) => void;
  /** 窄窗（< 1440）只允许 tab：版式菜单置灰 Stacked / Large。 */
  readonly wideLayoutsDisabled?: boolean | undefined;
  readonly onLevelClick?: ((intent: OrderBookLevelClick) => void) | undefined;
  /** 透传 `OrderBook`：档位变化 flash（壳读交易设置「Animate Order Book」注入）。 */
  readonly animateLevelChanges?: boolean | undefined;
  /**
   * 行情区第三个页签（ADR-0284 §3，SIGLA-2299）：市场群嵌入预览。只在 tab 版式出现；
   * stacked / large 同时显示盘口与成交，没有第三个位置。
   */
  readonly chat?: ReactNode | undefined;
  /** 受控选中页签（壳把选择存进交易设置，「记住上次的选择」）；不传则组件内自持。 */
  readonly paneTab?: OrderBookPaneTab | undefined;
  readonly onPaneTabChange?: ((tab: OrderBookPaneTab) => void) | undefined;
} & (
  | { readonly tradesStatus: RecentTradesStatus; readonly onTradesRetry: () => void }
  /** 未传时保留非 perps/spot 消费方的既有 waiting 语义。 */
  | { readonly tradesStatus?: undefined; readonly onTradesRetry?: undefined }
);

export function OrderBookPanel({
  asks,
  bids,
  market,
  referenceMid,
  spreadMetrics,
  grouping,
  stale = false,
  sizeUnit,
  onSizeUnitChange,
  trades,
  tradesStatus,
  onTradesRetry,
  getExplorerTxUrl,
  traderLinks,
  layout,
  onLayoutChange,
  wideLayoutsDisabled,
  onLevelClick,
  animateLevelChanges,
  chat,
  paneTab: controlledTab,
  onPaneTabChange,
}: OrderBookPanelProps): JSX.Element {
  const [localTab, setLocalTab] = useState<OrderBookPaneTab>("orderbook");
  const paneTab = controlledTab ?? localTab;
  const setPaneTab = (tab: OrderBookPaneTab) => {
    if (controlledTab === undefined) setLocalTab(tab);
    onPaneTabChange?.(tab);
  };
  const { elementRef, height } = useElementHeight();
  const visibleLevelsPerSide = resolveVisibleLevelsPerSide(layout, height);

  const orderBook = (
    <OrderBook
      stale={stale}
      asks={asks}
      bids={bids}
      market={market}
      referenceMid={referenceMid}
      spreadMetrics={spreadMetrics}
      grouping={grouping}
      sizeUnit={sizeUnit}
      onSizeUnitChange={onSizeUnitChange}
      visibleLevelsPerSide={visibleLevelsPerSide}
      onLevelClick={onLevelClick}
      animateLevelChanges={animateLevelChanges}
    />
  );
  const recentTradesList = (
    <RecentTradesList
      market={market}
      trades={trades}
      {...(tradesStatus === undefined ? {} : { status: tradesStatus, onRetry: onTradesRetry })}
      getExplorerTxUrl={getExplorerTxUrl}
      {...(traderLinks === undefined ? {} : { traderLinks })}
    />
  );

  if (layout !== "tab") {
    // pane 标题行高度直接吃布局算术用的同一个常量，两处各写一个魔数就会让档数算错。
    const paneHeaderHeight =
      layout === "large"
        ? ORDER_BOOK_LARGE_PANE_HEADER_HEIGHT
        : ORDER_BOOK_STACKED_PANE_HEADER_HEIGHT;

    return (
      <div
        ref={elementRef}
        className={cn(
          "trade-card h-full overflow-hidden",
          layout === "stacked" ? "flex flex-col" : "grid grid-cols-2",
        )}
        data-market-panel-layout={layout}
      >
        <section
          className={cn(
            "flex min-h-0 min-w-0 flex-col",
            layout === "large" && "border-border border-r",
          )}
          style={
            layout === "stacked"
              ? { height: calculateStackedOrderBookPaneHeight(height) }
              : undefined
          }
          data-testid="pane-orderbook"
        >
          <div
            className="text-body-lg flex shrink-0 items-center px-3 font-medium"
            style={{ height: paneHeaderHeight }}
          >
            <Trans>Order Book</Trans>
            {layout === "stacked" && (
              <div className="ml-auto">
                <MarketPanelLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
              </div>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-hidden">{orderBook}</div>
        </section>
        <section className="flex min-h-0 min-w-0 flex-1 flex-col" data-testid="pane-trades">
          <div
            className="text-body-lg flex shrink-0 items-center px-3 font-medium"
            style={{ height: paneHeaderHeight }}
          >
            <Trans context="trade-list">Trades</Trans>
            {layout === "large" && (
              <div className="ml-auto">
                <MarketPanelLayoutMenu layout={layout} onLayoutChange={onLayoutChange} />
              </div>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-hidden">{recentTradesList}</div>
        </section>
      </div>
    );
  }

  const showChatTab = chat !== undefined;
  // 交易设置里可能还留着 `chat`（市场暂无群 / 版式切走）：没有第三个页签时回落 Order Book，
  // 不让 Tabs 停在一个不存在的值上（空白面板）。
  const effectiveTab: OrderBookPaneTab = paneTab === "chat" && !showChatTab ? "orderbook" : paneTab;

  return (
    <Tabs
      value={effectiveTab}
      onValueChange={(v) => {
        setPaneTab(v as OrderBookPaneTab);
      }}
      // gap-0：uikit Tabs 根自带 gap-2，会在 tab 行与表头之间多垫 8px（稿无此间距）。
      // tab 行实渲高度 = ORDER_BOOK_PANEL_TABS_HEIGHT，改这里要同步那个常量。
      className="trade-card flex h-full flex-col gap-0 overflow-hidden"
    >
      {/* 页签行（SIGLA-2319 照 `web-trade` 第 1 批裁决 A）：trigger px-2 按内容宽、列表 min-w-0；
          ··· 版式菜单钉在行尾（右 8px），行右侧留 42px，保证 250px 宽下与最后一个页签至少隔 8px。 */}
      <div className="relative flex items-center pt-2 pr-[42px] pl-1">
        <FlatTabsList variant="line" className="min-w-0 gap-1">
          <TabsTrigger value="orderbook" data-testid="tab-orderbook" className={PANE_TAB_CLASS}>
            <Trans>Order Book</Trans>
          </TabsTrigger>
          <TabsTrigger value="trades" data-testid="tab-trades" className={PANE_TAB_CLASS}>
            <Trans context="trade-list">Trades</Trans>
          </TabsTrigger>
          {showChatTab && (
            <TabsTrigger value="chat" data-testid="tab-chat" className={PANE_TAB_CLASS}>
              <Trans>Chat</Trans>
            </TabsTrigger>
          )}
        </FlatTabsList>
        {/* flex：块级包一个 inline-flex 按钮会被行盒撑出 1.5px 下沉，tab 行就不是 34px 了。 */}
        <div className="absolute top-2 right-2 flex">
          <MarketPanelLayoutMenu
            layout={layout}
            onLayoutChange={onLayoutChange}
            wideLayoutsDisabled={wideLayoutsDisabled}
          />
        </div>
      </div>
      <TabsContent
        value="orderbook"
        className="flex-1 overflow-hidden"
        data-testid="pane-orderbook"
      >
        {orderBook}
      </TabsContent>
      <TabsContent value="trades" className="flex-1 overflow-hidden" data-testid="pane-trades">
        {recentTradesList}
      </TabsContent>
      {showChatTab && (
        <TabsContent value="chat" className="flex-1 overflow-hidden" data-testid="pane-chat">
          {chat}
        </TabsContent>
      )}
    </Tabs>
  );
}
