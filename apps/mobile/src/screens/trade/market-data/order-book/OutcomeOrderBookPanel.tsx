// Outcome 盘口容器 —— 摆放全归共用的 `OrderBookPanel`，本体只做数据装配：盘口 / spread 是 Yes 簿按当前
// 侧镜像投影（内核 `useOutcomeSideOrderBook`，买 Yes@p ≡ 卖 No@(1-p)），价格 = 0~1 概率，数量单位恒为份。
// 点价位 = `takeBookLevel` 回填限价：盘口已按当前侧镜像投影，回填的就是当前侧的价。
//
// 空簿（SIGLA-1569）：分组盘口要 bestBid 才能进 present；纯空 l2 被内核丢掉 → 交易面骨架永不收敛。
// 未分组 raw 簿仍会交付空快照，用它判定「已到且两侧皆空」换「No orders」空态；有档位的市场路径不变。
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import {
  useOutcomeOrderBook,
  useOutcomeSideOrderBook,
  type ActiveOutcomeMarket,
} from "@sigla/outcome";
import { formatOfficialQuote } from "@sigla/shared-kernel";

import { useScreenDemand } from "../../../../platform/navigation/screenDemandContext";
import {
  OrderBookGroupingSelector,
  OrderBookGroupingSheet,
  OrderBookStatePlaceholder,
  projectOrderBookGrouping,
} from "../../OrderBookGroupingSelector";
import { useOutcomeOrderTicketContext } from "../../OutcomeOrderTicketContext";
import {
  OrderBookPanel,
  type OrderBookLevelSelection,
  type OrderBookMarketConfig,
  type OrderBookPlaceholderRender,
} from "./OrderBookPanel";

export function OutcomeOrderBookPanel({
  market,
  availableHeight,
}: {
  readonly market: ActiveOutcomeMarket;
  readonly availableHeight?: number;
}) {
  const { t } = useLingui();
  const demand = useScreenDemand();
  const { outcomeMarket, side } = market;
  const ticket = useOutcomeOrderTicketContext();
  const {
    orderBook,
    snapshot,
    spreadMetrics: metrics,
    // raw 已到且两侧空 = 空盘口（分组簿可能仍 empty/骨架）；提交钮仍可点（IOC 会被取消）。
    isEmpty: bookEmpty,
  } = useOutcomeSideOrderBook(outcomeMarket, side, demand);
  const quoteCoin = outcomeMarket.quoteToken;
  const marketConfig: OrderBookMarketConfig = {
    // 稿：outcome 的 base 单位就是「份」，表头印 Shares 而非 `Size (Yes)`。
    baseCoin: t`Shares`,
    quoteCoin,
    formatOfficialPrice: (value) => outcomeMarket.formatOfficialPriceFormattedForDisplay(value),
    formatOfficialPriceFormatted: (value) =>
      outcomeMarket.formatOfficialPriceFormattedForDisplay(value),
    formatSizeForDisplay: (value) => outcomeMarket.formatSizeForDisplay(value),
    formatOrderBookQuoteValue: (value) => `${formatOfficialQuote(value)} ${quoteCoin}`,
    supportsQuoteUnit: false,
  };
  const grouping = (
    <OrderBookGroupingSelector
      state={orderBook}
      renderSheet={(onDone) => <OutcomeOrderBookGroupingSheet market={market} onDone={onDone} />}
    />
  );
  const placeholder: OrderBookPlaceholderRender = (placeholderMetrics) =>
    bookEmpty ? (
      <View
        testID="outcome-order-book-empty"
        className={`min-h-40 items-center justify-center px-1 ${placeholderMetrics !== undefined ? "flex-1" : ""}`}
        accessibilityRole="text"
      >
        <Text className="text-center text-caption text-muted-foreground">
          <Trans>No orders</Trans>
        </Text>
      </View>
    ) : (
      <OrderBookStatePlaceholder state={orderBook} metrics={placeholderMetrics} />
    );
  // 空簿不走 ready（即便将来内核放行空 snapshot）：档位区只显示空态，不铺破折号行。
  const bookState =
    !bookEmpty && snapshot !== undefined
      ? {
          status: "ready" as const,
          grouping,
          placeholder,
          snapshot,
          stale: orderBook.stale,
        }
      : { status: "unready" as const, grouping, placeholder };

  const onPickLevel = (selection: OrderBookLevelSelection): void => {
    ticket.dispatch({
      type: "takeBookLevel",
      level: {
        level: { px: selection.level.px, total: selection.level.total },
        side: selection.side,
        column: selection.column,
        unit: selection.unit,
      },
    });
  };

  return (
    <View testID="outcome-order-book">
      <OrderBookPanel
        market={marketConfig}
        book={bookState}
        metrics={{ ...metrics, midPx: metrics.mid?.toFixed() }}
        onPickLevel={onPickLevel}
        // 中缝价 = 当前侧 mark（概率）；outcome 没有逐笔 tick 着色，色按侧走（Yes 涨色 / No 跌色，稿同）。
        lastTrade={{
          lastPx: market.chance?.toFixed(),
          direction: side === "yes" ? "up" : "down",
        }}
        height={availableHeight}
      />
    </View>
  );
}

function OutcomeOrderBookGroupingSheet({
  market,
  onDone,
}: {
  readonly market: ActiveOutcomeMarket;
  readonly onDone: () => void;
}) {
  const orderBook = useOutcomeOrderBook(market.outcomeMarket, useScreenDemand());
  return <OrderBookGroupingSheet state={projectOrderBookGrouping(orderBook)} onDone={onDone} />;
}
