/**
 * OrderBookView —— perps 盘口 adapter（薄壳）。
 *
 * 订阅 perps 行情层数据，映射成 `@sigla/widgets/OrderBookPanel` 的通用接口。
 * 所有盘口 UI 逻辑（聚合/格式化/视图 state）均在 widget 内完成。
 */
import type { JSX } from "react";

import { useMasterAddress } from "@sigla/account";
import {
  useActiveCoin,
  useActiveMarket,
  useMarketPriceFormatter,
  useOpenOrders,
  useOrderBookPriceFormatterState,
  useOrderTicketSelection,
  usePerpsOrderBook,
  useRecentTrades,
} from "@sigla/perps";
import { perpBaseSymbol, perpsOwnOrderMarkers, projectPerpsSpread } from "@sigla/perps/shell";
import { ACTIVE_MARKET_DATA_DEMAND, isHlOrderBookRenderable } from "@sigla/shared-kernel";
import {
  setMarketPanelLayout,
  setMarketPanelTab,
  useAnimateOrderBook,
  useMarketPanelTab,
} from "@sigla/trade-settings";
import { OrderBookPanel } from "@sigla/widgets";

import { platformRuntime } from "@/boot/platformRuntime";
import { useRecentTradeTraderLinks } from "@/platform/routing/useOpenTrader";
import { useEffectiveMarketPanelLayout } from "@/platform/trade/useEffectiveMarketPanelLayout";

import { toOrderBookMarketConfig } from "../orderBookMarketConfig";
import { useOptionalPerpsOrderTicketContext } from "../PerpsOrderTicketContext";
import { useMarketChatSlot } from "../useMarketChatSlot";
import { usePerpsOrderBookQuote } from "../usePerpsOrderBookQuote";
import { usePerpsOrderSizeUnit } from "../usePerpsOrderSizeUnit";

export function OrderBookView(): JSX.Element {
  // market 可为 undefined（HL universe 未解析）：盘口照常渲染 tabs + 列头 + 空表，
  // 不再由整页 loading 遮罩代劳（见 UnifiedTradeSurface）。
  const market = useActiveMarket();
  // 币种字符串比 market entity 早到，列头 `SIZE (ETH)` 不必等 universe。
  const coin = useActiveCoin();
  const orderBook = usePerpsOrderBook(market, ACTIVE_MARKET_DATA_DEMAND);
  const controller = useOptionalPerpsOrderTicketContext();
  const bbo = useOrderTicketSelection(controller?.ticket, (view) => view.fields.bbo);
  const referencePrice = useOrderTicketSelection(controller?.ticket, (view) => view.fields.mid);
  const bookPrefillDisabled = useOrderTicketSelection(
    controller?.ticket,
    (view) => view.fields.bookPrefillDisabled,
  );
  const priceFormatting = useOrderBookPriceFormatterState(market, ACTIVE_MARKET_DATA_DEMAND);
  const formatSpread = useMarketPriceFormatter(market, ACTIVE_MARKET_DATA_DEMAND);
  const recentTrades = useRecentTrades(market?.coin, ACTIVE_MARKET_DATA_DEMAND);
  const traderLinks = useRecentTradeTraderLinks();
  const isTradesPrecisionPending =
    recentTrades.status === "ready" && !priceFormatting.isReferencePriceReady;
  const { layout: marketPanelLayout, isNarrow } = useEffectiveMarketPanelLayout();
  const animateOrderBook = useAnimateOrderBook();
  const paneTab = useMarketPanelTab();
  const addr = useMasterAddress();
  const openOrders = useOpenOrders(addr, ACTIVE_MARKET_DATA_DEMAND).data ?? [];
  const { sizeUnit, selectSizeUnit } = usePerpsOrderSizeUnit();
  const { quoteCoin, supportsQuoteUnit } = usePerpsOrderBookQuote(market);
  // mid 未到时 formatter 只能回退最大位数；先保留 chrome，避免真实档位随后改写尾零。
  const renderable = isHlOrderBookRenderable(orderBook);
  const canDisplayPrices = renderable && priceFormatting.isReferencePriceReady;
  const hasOwnOrderAtLevel = perpsOwnOrderMarkers(
    renderable && market !== undefined
      ? {
          orders: openOrders,
          coin: market.coin,
          groupingStep: orderBook.activeStep,
        }
      : null,
  );
  const spreadMetrics = projectPerpsSpread(bbo);
  const coinBaseSymbol = perpBaseSymbol(coin ?? "");
  const asks = canDisplayPrices
    ? orderBook.snapshot.asks.map((level) => ({
        ...level,
        hasMarker: hasOwnOrderAtLevel("ask", level.px),
      }))
    : [];
  const bids = canDisplayPrices
    ? orderBook.snapshot.bids.map((level) => ({
        ...level,
        hasMarker: hasOwnOrderAtLevel("bid", level.px),
      }))
    : [];
  const orderBookTrades = recentTrades.trades.map((trade) => ({
    px: trade.price.toFixed(),
    sz: trade.size.toFixed(),
    side: trade.side,
    hash: trade.hash,
    time: trade.timestamp,
    tid: trade.tid,
    identity: trade.identity,
    hasExplorerLink: trade.hasExplorerLink,
    ...(trade.buyer === undefined ? {} : { buyer: trade.buyer }),
    ...(trade.seller === undefined ? {} : { seller: trade.seller }),
  }));

  // 市场没有群（`none`）时不画 Chat 页签（ADR-0284 §1）。
  const chat = useMarketChatSlot(coin === undefined ? null : `perp:${coin}`, paneTab === "chat");
  return (
    <OrderBookPanel
      asks={asks}
      bids={bids}
      referenceMid={referencePrice ?? null}
      spreadMetrics={spreadMetrics}
      stale={orderBook.stale}
      market={toOrderBookMarketConfig(
        market,
        {
          baseCoin: market?.baseSymbol ?? coinBaseSymbol,
          quoteCoin: quoteCoin ?? "",
          supportsQuoteUnit,
        },
        priceFormatting.formatPrice,
        formatSpread,
      )}
      grouping={{
        options: orderBook.options,
        selectedOptionId: orderBook.selectedOptionId,
        // 断线不再禁用：留着旧快照时 options 仍然有效，选一档就等于重订阅一次（自然的重试）。
        // 只在没有 options、或切档位在途（防连点切两次）时禁。
        disabled: orderBook.options.length === 0 || orderBook.pendingOptionId !== undefined,
        onSelect: orderBook.select,
      }}
      sizeUnit={sizeUnit}
      animateLevelChanges={animateOrderBook}
      onSizeUnitChange={selectSizeUnit}
      trades={isTradesPrecisionPending ? [] : orderBookTrades}
      tradesStatus={isTradesPrecisionPending ? "loading" : recentTrades.status}
      onTradesRetry={recentTrades.retry}
      layout={marketPanelLayout}
      wideLayoutsDisabled={isNarrow}
      onLayoutChange={setMarketPanelLayout}
      paneTab={paneTab}
      onPaneTabChange={setMarketPanelTab}
      chat={chat}
      getExplorerTxUrl={(hash) => platformRuntime.network.getExplorerTxUrl(hash)}
      traderLinks={traderLinks}
      onLevelClick={
        // 盘口 feed 非 fresh 时不回填（ADR-0324 决定 7）：旧档位价不能进下单草稿。
        bookPrefillDisabled === true
          ? undefined
          : (intent) => {
              if (!market) return;
              controller?.ticket.dispatch({ type: "takeBookLevel", level: intent });
            }
      }
    />
  );
}
