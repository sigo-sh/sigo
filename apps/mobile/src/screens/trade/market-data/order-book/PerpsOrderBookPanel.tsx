import { useMasterAddress } from "@sigla/account";
import {
  useLastPriceChange,
  useOpenOrders,
  useOrderBookPriceFormatterState,
  useOrderTicketSelection,
  usePerpsOrderBook,
  type PerpMarket,
} from "@sigla/perps";
import { perpsOwnOrderMarkers, projectPerpsSpread } from "@sigla/perps/shell";
import { usePerpCollateralSymbol } from "@sigla/portfolio";
import { isHlOrderBookRenderable } from "@sigla/shared-kernel";

import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import {
  OrderBookGroupingSelector,
  OrderBookStatePlaceholder,
} from "../../OrderBookGroupingSelector";
import { usePerpsOrderTicketContext } from "../../PerpsOrderTicketContext";
import {
  OrderBookPanel,
  type OrderBookLevelSelection,
  type OrderBookMarketConfig,
  type OrderBookPlaceholderRender,
} from "./OrderBookPanel";
import { TradeFundingStrip } from "./TradeFundingStrip";

export function PerpsOrderBookPanel({
  market,
  availableHeight,
}: {
  readonly market: PerpMarket;
  readonly availableHeight?: number;
}) {
  const demand = useScreenDemand();
  const orderBook = usePerpsOrderBook(market, demand);
  // 参考价也走 demand：它是盘口 isReady 的输入，跟着 sheet 掉就等于 sheet 一开就出骨架。
  const priceFormatting = useOrderBookPriceFormatterState(market, demand);
  const masterAddress = useMasterAddress();
  const openOrders = useOpenOrders(masterAddress, demand);
  const ticket = usePerpsOrderTicketContext();
  const fields = useOrderTicketSelection(ticket, (view) => ({
    bbo: view.fields.bbo,
    mid: view.fields.mid,
    bookPrefillDisabled: view.fields.bookPrefillDisabled,
  }));
  const metrics = projectPerpsSpread(fields.bbo);
  // 中缝的最新价（tick 着色）——设计稿把它从头部挪到了这里。
  const lastTrade = useLastPriceChange(market.coin, demand);
  const renderable = isHlOrderBookRenderable(orderBook);
  const isReady = renderable && priceFormatting.isReferencePriceReady;
  const hasOwnOrderAtLevel = perpsOwnOrderMarkers(
    renderable && masterAddress !== undefined && openOrders.isSuccess
      ? {
          orders: openOrders.data,
          coin: market.coin,
          groupingStep: orderBook.activeStep,
        }
      : null,
  );
  const quoteCoin = usePerpCollateralSymbol(market, demand);
  const marketConfig: OrderBookMarketConfig = {
    baseCoin: market.baseSymbol,
    quoteCoin: quoteCoin ?? "",
    // headless 的 `formatPrice` 名字还没跟上门名（归 SIGLA-747），但它已指向镜像门工厂
    // （`createOfficialPriceFormatterForDisplay`，ROUND_HALF_UP）——盘口档位价是只读镜像。
    formatOfficialPrice: priceFormatting.formatPrice,
    formatOfficialPriceFormatted: (value) => market.formatOfficialPriceFormatted(value),
    formatSizeForDisplay: (value) => market.formatSizeFormatted(value),
    formatOrderBookQuoteValue: (value) => market.formatOrderBookQuoteValue(value),
    // 抵押币符号解析成功才给切 quote 单位；解析不到不臆造 USDC，锁 base（SIGLA-595）。
    supportsQuoteUnit: quoteCoin !== undefined,
  };
  const onPickLevel = (selection: OrderBookLevelSelection): void => {
    ticket.dispatch({ type: "takeBookLevel", level: selection });
  };
  const grouping = <OrderBookGroupingSelector market={market} state={orderBook} />;
  // 盘口就绪但高度/价格格式化还没到位时也走骨架（SIGLA-591）；骨架只读 feed / pendingOptionId
  // 与面板算好的排版量（档数 / 行距，SIGLA-643）。
  const placeholder: OrderBookPlaceholderRender = (metrics) => (
    <OrderBookStatePlaceholder state={orderBook} metrics={metrics} />
  );
  const panelBookState =
    isReady && renderable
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
  // funding 条只归 perps（spot 无资金费），经 `leading` 进盘口列、按内容自然占高——它吃系统
  // 字体缩放，占多高由布局说了算，档位槽自动让出（SIGLA-591）。
  return (
    <OrderBookPanel
      market={marketConfig}
      book={panelBookState}
      metrics={{ ...metrics, midPx: fields.mid }}
      lastTrade={lastTrade}
      // 盘口 feed 非 fresh 时不回填（ADR-0324 决定 7）：旧档位价不能进下单草稿。
      onPickLevel={fields.bookPrefillDisabled ? undefined : onPickLevel}
      hasOwnOrderAtLevel={hasOwnOrderAtLevel}
      height={availableHeight}
      leading={<TradeFundingStrip coin={market.coin} />}
    />
  );
}
