/**
 * perps OrderBook adapter — 供 compact 交易布局消费（无内嵌成交 tab 版本）。
 *
 * 只读：compact 下单表单在底部抽屉里、不与盘口同屏，点档位回填等于静默改写看不见的草稿，
 * 故不注入 `onLevelClick`（对齐官方窄屏 Order Book 页签，SIGLA-1114 / ADR-0103）。
 */
import type { JSX } from "react";

import {
  useOrderBookPriceFormatterState,
  useOrderTicketSelection,
  usePerpsOrderBook,
  type PerpMarket,
} from "@sigla/perps";
import { projectPerpsSpread } from "@sigla/perps/shell";
import { ACTIVE_MARKET_DATA_DEMAND, isHlOrderBookRenderable } from "@sigla/shared-kernel";
import { useAnimateOrderBook } from "@sigla/trade-settings";
import { OrderBookWidget } from "@sigla/widgets";

import { toOrderBookMarketConfig } from "../orderBookMarketConfig";
import { useOptionalPerpsOrderTicketContext } from "../PerpsOrderTicketContext";
import { usePerpsOrderBookQuote } from "../usePerpsOrderBookQuote";
import { usePerpsOrderSizeUnit } from "../usePerpsOrderSizeUnit";

export interface OrderBookProps {
  readonly market: PerpMarket;
}

export function OrderBook({ market }: OrderBookProps): JSX.Element {
  const orderBook = usePerpsOrderBook(market, ACTIVE_MARKET_DATA_DEMAND);
  const controller = useOptionalPerpsOrderTicketContext();
  const bbo = useOrderTicketSelection(controller?.ticket, (view) => view.fields.bbo);
  const mid = useOrderTicketSelection(controller?.ticket, (view) => view.fields.mid);
  const { sizeUnit, selectSizeUnit } = usePerpsOrderSizeUnit();
  const { quoteCoin, supportsQuoteUnit } = usePerpsOrderBookQuote(market);
  const animateOrderBook = useAnimateOrderBook();
  const priceFormatting = useOrderBookPriceFormatterState(market, ACTIVE_MARKET_DATA_DEMAND);
  const spreadMetrics = projectPerpsSpread(bbo);

  const renderable = isHlOrderBookRenderable(orderBook);
  const canDisplayPrices = renderable && priceFormatting.isReferencePriceReady;

  return (
    <OrderBookWidget
      variant="sideBySide"
      asks={canDisplayPrices ? orderBook.snapshot.asks : []}
      bids={canDisplayPrices ? orderBook.snapshot.bids : []}
      referenceMid={mid ?? null}
      spreadMetrics={spreadMetrics}
      stale={orderBook.stale}
      market={toOrderBookMarketConfig(
        market,
        { baseCoin: market.baseSymbol, quoteCoin: quoteCoin ?? "", supportsQuoteUnit },
        priceFormatting.formatPrice,
        (value) => market.formatOfficialPriceFormatted(value.toFixed()),
      )}
      grouping={{
        options: orderBook.options,
        selectedOptionId: orderBook.selectedOptionId,
        disabled: orderBook.options.length === 0 || orderBook.pendingOptionId !== undefined,
        onSelect: orderBook.select,
      }}
      sizeUnit={sizeUnit}
      animateLevelChanges={animateOrderBook}
      onSizeUnitChange={selectSizeUnit}
    />
  );
}
