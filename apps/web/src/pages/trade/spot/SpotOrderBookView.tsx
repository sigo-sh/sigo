/**
 * SpotOrderBookView —— spot 盘口 adapter（薄壳）。
 *
 * 订阅 spot 行情层数据，映射成 `@sigla/widgets/OrderBookPanel` 的通用接口。
 * grouping 由 Spot context 经 HL 服务端完成；widget 只消费中立 control 与服务端档位。
 */
import type { JSX } from "react";

import { ACTIVE_MARKET_DATA_DEMAND, isHlOrderBookRenderable } from "@sigla/shared-kernel";
import {
  useActiveSpotCoin,
  useActiveSpotMarket,
  useSpotOrderBook,
  useSpotOrderBookPriceFormatterState,
  useSpotOrderTicketSelection,
  useSpotRecentTrades,
  useSpotSpread,
} from "@sigla/spot";
import {
  setMarketPanelLayout,
  setMarketPanelTab,
  useAnimateOrderBook,
  useMarketPanelTab,
} from "@sigla/trade-settings";
import { OrderBookPanel, OrderBookWidget, type OrderBookProps } from "@sigla/widgets";

import { platformRuntime } from "@/boot/platformRuntime";
import { useRecentTradeTraderLinks } from "@/platform/routing/useOpenTrader";
import { useEffectiveMarketPanelLayout } from "@/platform/trade/useEffectiveMarketPanelLayout";

import { toOrderBookMarketConfig } from "../orderBookMarketConfig";
import { useMarketChatSlot } from "../useMarketChatSlot";
import { useOptionalSpotOrderTicketContext } from "./SpotOrderTicketContext";
import { toWidgetSpotTrades } from "./toWidgetSpotTrades";
import { useSpotOrderSizeUnit } from "./useSpotOrderSizeUnit";

export interface SpotOrderBookViewProps {
  /**
   * 盘口只读：不注入 `onLevelClick`，点档位不回填下单草稿。由壳按布局决定——compact 布局里
   * Order Book 与 Trade 表单分处两个页签，对齐官方窄屏 Order Book 页签不回填（SIGLA-1114 / ADR-0103）。
   */
  readonly isReadOnly?: boolean;
  readonly isCompact?: boolean;
}

export function SpotOrderBookView({
  isCompact = false,
  isReadOnly = false,
}: SpotOrderBookViewProps): JSX.Element {
  const market = useActiveSpotMarket(ACTIVE_MARKET_DATA_DEMAND);
  const activeCoin = useActiveSpotCoin();
  const orderBook = useSpotOrderBook(market, ACTIVE_MARKET_DATA_DEMAND);
  // Spread 走独立 bbo channel：可视档位随 grouping 变粗，价差读数必须仍是真实 BBO。
  const spreadMetrics = useSpotSpread(market, ACTIVE_MARKET_DATA_DEMAND);
  const recentTrades = useSpotRecentTrades(market?.wsCoin ?? "", ACTIVE_MARKET_DATA_DEMAND);
  const { layout: marketPanelLayout, isNarrow } = useEffectiveMarketPanelLayout();
  const animateOrderBook = useAnimateOrderBook();
  const paneTab = useMarketPanelTab();
  const priceFormatting = useSpotOrderBookPriceFormatterState(market, ACTIVE_MARKET_DATA_DEMAND);
  const isTradesPrecisionPending =
    recentTrades.status === "ready" && !priceFormatting.isReferencePriceReady;
  const traderLinks = useRecentTradeTraderLinks();
  const ticket = useOptionalSpotOrderTicketContext()?.ticket;
  const bookPrefillDisabled = useSpotOrderTicketSelection(
    ticket,
    ({ fields }) => fields.bookPrefillDisabled,
  );
  const [baseCoin = "", quoteCoin = "USDC"] = activeCoin.split("/");
  const { sizeUnit, selectSizeUnit } = useSpotOrderSizeUnit();
  const renderable = isHlOrderBookRenderable(orderBook);
  const canDisplayPrices = renderable && priceFormatting.isReferencePriceReady;

  const bookProps: OrderBookProps = {
    asks: canDisplayPrices ? orderBook.snapshot.asks : [],
    bids: canDisplayPrices ? orderBook.snapshot.bids : [],
    spreadMetrics,
    stale: orderBook.stale,
    market: toOrderBookMarketConfig(
      market,
      {
        baseCoin: market?.baseDisplayName ?? baseCoin,
        quoteCoin: market?.quoteDisplayName ?? quoteCoin,
      },
      priceFormatting.formatPrice,
      // 价差保留独立格式，不随盘口列补零。
      market ? (value) => market.formatOfficialPriceFormatted(value.toFixed()) : undefined,
    ),
    grouping: {
      options: orderBook.options,
      selectedOptionId: orderBook.selectedOptionId,
      disabled: orderBook.options.length === 0 || orderBook.pendingOptionId !== undefined,
      onSelect: orderBook.select,
    },
    sizeUnit,
    animateLevelChanges: animateOrderBook,
    onSizeUnitChange: selectSizeUnit,
  };

  // 市场没有群（`none`）时不画 Chat 页签（ADR-0284 §1）。
  const chat = useMarketChatSlot(
    market === undefined ? null : `spot:${market.tokenId}`,
    paneTab === "chat",
  );
  return isCompact ? (
    <OrderBookWidget {...bookProps} variant="sideBySide" />
  ) : (
    <OrderBookPanel
      {...bookProps}
      trades={isTradesPrecisionPending ? [] : toWidgetSpotTrades(recentTrades)}
      traderLinks={traderLinks}
      tradesStatus={isTradesPrecisionPending ? "loading" : recentTrades.status}
      onTradesRetry={recentTrades.retry}
      layout={marketPanelLayout}
      wideLayoutsDisabled={isNarrow}
      onLayoutChange={setMarketPanelLayout}
      paneTab={paneTab}
      onPaneTabChange={setMarketPanelTab}
      chat={chat}
      getExplorerTxUrl={(hash) => platformRuntime.network.getExplorerTxUrl(hash)}
      onLevelClick={
        // 盘口 feed 非 fresh 时不回填（ADR-0324 决定 7）：旧档位价不能进下单草稿。
        isReadOnly || bookPrefillDisabled === true
          ? undefined
          : (intent) => {
              ticket?.dispatch({ type: "takeBookLevel", level: intent });
            }
      }
    />
  );
}
