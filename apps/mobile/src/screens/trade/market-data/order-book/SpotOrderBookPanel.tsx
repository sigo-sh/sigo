import { View } from "react-native";
import BigNumber from "bignumber.js";

import { isHlOrderBookRenderable, type Numeric } from "@sigla/shared-kernel";
import {
  useSpotLastPriceChange,
  useSpotOrderBook,
  useSpotOrderBookPriceFormatterState,
  useSpotOrderBookSelection,
  useSpotOrderTicketSelection,
  useSpotSpread,
  type SpotMarket,
} from "@sigla/spot";

import { compactAmount } from "../../../../platform/format/compactAmount";
import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import {
  OrderBookGroupingSelector,
  OrderBookGroupingSheet,
  OrderBookStatePlaceholder,
  projectOrderBookGrouping,
} from "../../OrderBookGroupingSelector";
import { useSpotOrderTicketContext } from "../../spotOrderTicketContext";
import {
  OrderBookPanel,
  type OrderBookLevelSelection,
  type OrderBookMarketConfig,
  type OrderBookPlaceholderRender,
} from "./OrderBookPanel";

const COMPACT_AMOUNT_THRESHOLD = new BigNumber(1_000);

function formatSpotOrderBookAmount(
  value: Numeric,
  formatExact: (amount: Numeric) => string,
): string {
  const amount = new BigNumber(value);
  return amount.abs().gte(COMPACT_AMOUNT_THRESHOLD) ? compactAmount(amount) : formatExact(value);
}

export function SpotOrderBookPanel({
  market,
  availableHeight,
}: {
  readonly market: SpotMarket;
  readonly availableHeight?: number;
}) {
  const demand = useScreenDemand();
  const orderBook = useSpotOrderBook(market, demand);
  const metrics = useSpotSpread(market, demand);
  // 中缝的最新价（tick 着色）——设计稿把它从头部挪到了这里。
  const lastTrade = useSpotLastPriceChange(market.wsCoin, demand);
  const ticket = useSpotOrderTicketContext();
  const bookPrefillDisabled = useSpotOrderTicketSelection(
    ticket,
    ({ fields }) => fields.bookPrefillDisabled,
  );
  const priceFormatting = useSpotOrderBookPriceFormatterState(market, demand);
  const marketConfig: OrderBookMarketConfig = {
    baseCoin: market.baseDisplayName,
    quoteCoin: market.quoteDisplayName,
    formatOfficialPrice: priceFormatting.formatPrice,
    formatOfficialPriceFormatted: (value) => market.formatOfficialPriceFormatted(value),
    formatSizeForDisplay: (value) =>
      formatSpotOrderBookAmount(value, (amount) => market.formatSizeFormatted(amount)),
    formatOrderBookQuoteValue: (value) =>
      formatSpotOrderBookAmount(value, (amount) => market.formatOrderBookQuoteValue(amount)),
    supportsQuoteUnit: true,
  };
  const grouping = (
    <OrderBookGroupingSelector
      state={orderBook}
      renderSheet={(onDone) => <SpotOrderBookGroupingSheet market={market} onDone={onDone} />}
    />
  );
  // 盘口就绪但高度还没测出时也走骨架（SIGLA-591）；骨架只读 feed / pendingOptionId 与面板
  // 算好的排版量（档数 / 行距，SIGLA-643）。
  const placeholder: OrderBookPlaceholderRender = (metrics) => (
    <OrderBookStatePlaceholder state={orderBook} metrics={metrics} />
  );
  const bookState =
    isHlOrderBookRenderable(orderBook) && priceFormatting.isReferencePriceReady
      ? {
          status: "ready" as const,
          grouping,
          placeholder,
          snapshot: orderBook.snapshot,
          stale: orderBook.stale,
        }
      : {
          status: "unready" as const,
          grouping,
          placeholder,
        };
  const onPickLevel = (selection: OrderBookLevelSelection): void => {
    ticket.dispatch({
      type: "takeBookLevel",
      level: {
        level: {
          px: selection.level.px,
          total: selection.level.total,
          totalQuote: selection.level.totalQuote,
        },
        side: selection.side,
        column: selection.column,
        unit: selection.unit,
      },
    });
  };

  return (
    <View testID="spot-order-book">
      <OrderBookPanel
        market={marketConfig}
        book={bookState}
        metrics={{ ...metrics, midPx: metrics.mid?.toFixed() }}
        lastTrade={lastTrade}
        // 盘口 feed 非 fresh 时不回填（ADR-0324 决定 7）：旧档位价不能进下单草稿。
        onPickLevel={bookPrefillDisabled ? undefined : onPickLevel}
        height={availableHeight}
      />
    </View>
  );
}

function SpotOrderBookGroupingSheet({
  market,
  onDone,
}: {
  readonly market: SpotMarket;
  readonly onDone: () => void;
}) {
  return (
    <OrderBookGroupingSheet
      state={useSpotOrderBookSelection(market, projectOrderBookGrouping, useScreenDemand())}
      onDone={onDone}
    />
  );
}
