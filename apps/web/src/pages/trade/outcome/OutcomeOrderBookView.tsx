import { useLingui } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import {
  useActiveOutcomeMarket,
  useOutcomeOrderTicketSelection,
  useOutcomeSideOrderBook,
  useOutcomeSideRecentTrades,
  type OutcomeMarket,
  type OutcomeOrderTicketController,
} from "@sigla/outcome";
import { outcomeSideLabels } from "@sigla/outcome/shell";
import { ACTIVE_MARKET_DATA_DEMAND, formatOfficialQuote } from "@sigla/shared-kernel";
import {
  setMarketPanelLayout,
  setMarketPanelTab,
  setOrderSizeUnit,
  useAnimateOrderBook,
  useMarketPanelTab,
  useOrderSizeUnit,
} from "@sigla/trade-settings";
import { OrderBookPanel } from "@sigla/widgets";

import { platformRuntime } from "@/boot/platformRuntime";
import { useEffectiveMarketPanelLayout } from "@/platform/trade/useEffectiveMarketPanelLayout";

import { useMarketChatSlot } from "../useMarketChatSlot";
import { useOptionalOutcomeOrderTicketContext } from "./OutcomeOrderTicketContext";

/**
 * outcome 档位价 = 0~1 概率，走 OutcomeMarket 镜像权威值门（ADR-0134 门 1）。
 * market 缺省 = 该市场尚未解析：此时没有任何 level 会流进来，identity 只在零行时可达
 * （同 `toOrderBookMarketConfig`），**不**给金融数值编默认精度。
 */
function outcomePriceFormatter(market: OutcomeMarket | undefined): (px: string) => string {
  return market ? (px) => market.formatOfficialPriceFormattedForDisplay(px) : (px) => px;
}

export function OutcomeOrderBookView() {
  const context = useOptionalOutcomeOrderTicketContext();
  return context === null ? null : <ReadyOutcomeOrderBookView ticket={context.ticket} />;
}

function ReadyOutcomeOrderBookView({ ticket }: { readonly ticket: OutcomeOrderTicketController }) {
  const { t } = useLingui();
  const { market } = useActiveOutcomeMarket(ACTIVE_MARKET_DATA_DEMAND);
  const outcomeMarket = market?.outcomeMarket;
  const outcomeSide = useOutcomeOrderTicketSelection(ticket, ({ fields }) => fields.outcomeSide);
  const sideLabels = outcomeSideLabels(market?.slot.sides);
  const selectedSideLabel = sideLabels[outcomeSide] ?? "—";
  // 盘口 / spread / 成交都按当前侧镜像投影（内核读模型）；size 截 lot 后无尾零。
  const { orderBook, snapshot, spreadMetrics, formatSize } = useOutcomeSideOrderBook(
    outcomeMarket,
    outcomeSide,
    ACTIVE_MARKET_DATA_DEMAND,
  );
  const trades = useOutcomeSideRecentTrades(outcomeMarket, outcomeSide);
  const { layout: marketPanelLayout, isNarrow } = useEffectiveMarketPanelLayout();
  const animateOrderBook = useAnimateOrderBook();
  const paneTab = useMarketPanelTab();
  const sizeUnit = useOrderSizeUnit();

  // 表头报价币种按 quoteToken 派生（USDC/USDH），不再写死 USDC。
  const quoteCoin = market?.outcomeMarket.quoteToken ?? "USDC";

  // 市场没有群（`none`）时不画 Chat 页签（ADR-0284 §1）。
  const chat = useMarketChatSlot(
    outcomeMarket === undefined ? null : `outcome:${outcomeMarket.outcomeId}`,
    paneTab === "chat",
  );
  return (
    <OrderBookPanel
      asks={snapshot?.asks ?? []}
      bids={snapshot?.bids ?? []}
      stale={orderBook.stale}
      spreadMetrics={spreadMetrics}
      market={{
        baseCoin: `${market?.slot.name ?? ""} ${selectedSideLabel}`.trim(),
        // 稿 09-29：outcome 的 base 单位就是「份」，表头 / 单位下拉印 Shares 而非 `Size (BTC Up)`。
        baseUnitLabel: t`Shares`,
        quoteCoin,
        formatOfficialPrice: outcomePriceFormatter(outcomeMarket),
        ...(outcomeMarket
          ? { formatSpread: (value: BigNumber) => outcomeMarket.formatOfficialPrice(value) }
          : {}),
        formatSize,
        formatOrderBookQuoteValue: (notional: BigNumber) =>
          `${formatOfficialQuote(notional)} ${quoteCoin}`,
      }}
      grouping={{
        options: orderBook.options,
        selectedOptionId: orderBook.selectedOptionId,
        disabled: orderBook.options.length === 0 || orderBook.pendingOptionId !== undefined,
        onSelect: orderBook.select,
      }}
      sizeUnit={sizeUnit}
      animateLevelChanges={animateOrderBook}
      onSizeUnitChange={setOrderSizeUnit}
      trades={trades}
      layout={marketPanelLayout}
      wideLayoutsDisabled={isNarrow}
      onLayoutChange={setMarketPanelLayout}
      paneTab={paneTab}
      onPaneTabChange={setMarketPanelTab}
      chat={chat}
      getExplorerTxUrl={(hash) => platformRuntime.network.getExplorerTxUrl(hash)}
      onLevelClick={(intent) => ticket.dispatch({ type: "takeBookLevel", level: intent })}
    />
  );
}
