// 行情详情屏 · spot 面（SIGLA-597）—— 与 perps 面同骨架：头部 + K 线 + 底部 tab + 吸底 CTA。
// 差异只在能力集：Funding tab **缺席**（现货无资金费，ADR-0117），底部只剩盘口 / 成交两档；
// CTA 两颗印 Buy / Sell。当前币读 spot active-market store（同 Trade tab 的现货面）。
import { ScrollView } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useActiveSpotMarket, useSpotCandleFeed } from "@sigla/spot";
import { presetSpotOrderSide } from "@sigla/spot/shell";

import { MarketPickerSheet } from "../../../platform/market-picker/MarketPickerSheet";
import { useMarketPicker } from "../../../platform/market-picker/useMarketPicker";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { ChartActionBar } from "./ChartActionBar";
import { ChartBottomTabsShell } from "./ChartBottomTabsShell";
import { spotChartMarketView } from "./chartMarket";
import {
  ChartFrame,
  ChartLoading,
  useOpenTradeFromChart,
  type ChartPresentation,
} from "./ChartPresentation";
import { KlineChart } from "./kline/KlineChart";
import { SpotChartHeader } from "./spot/SpotChartHeader";
import {
  SpotChartOrderBookGroupingTrigger,
  SpotChartOrderBookTab,
} from "./spot/SpotChartOrderBookTab";
import { SpotChartRecentTradesTab } from "./spot/SpotChartRecentTradesTab";

export function SpotChartSurface({ presentation }: { readonly presentation: ChartPresentation }) {
  const { t } = useLingui();
  const market = useActiveSpotMarket(useScreenDemand());
  const candleFeed = useSpotCandleFeed();
  const openTrade = useOpenTradeFromChart(presentation);
  const picker = useMarketPicker({ keepSurface: true });

  if (market === undefined) return <ChartLoading presentation={presentation} />;

  // CTA：预设方向（写共享 spot draft）+ 落 Trade tab（本屏不嵌下单；sheet 呈现由持有者整栈收起）。
  const goTrade = (side: "buy" | "sell") => {
    presetSpotOrderSide(side);
    openTrade();
  };

  return (
    // 顶部归原生导航栏（价格块不滚，整屏排在栏下），屏底安全区由 BottomActionBar 自管。
    <ChartFrame presentation={presentation}>
      <SpotChartHeader
        market={market}
        presentation={presentation}
        onPicker={() => void picker.open()}
      />
      <MarketPickerSheet picker={picker} />
      <ScrollView className="flex-1">
        <KlineChart market={spotChartMarketView(market)} candleFeed={candleFeed} />
        <ChartBottomTabsShell
          tabs={[
            {
              key: "book",
              label: t`Order book`,
              right: <SpotChartOrderBookGroupingTrigger market={market} />,
              render: () => <SpotChartOrderBookTab market={market} />,
            },
            {
              key: "trades",
              label: t`Recent trades`,
              render: () => <SpotChartRecentTradesTab market={market} />,
            },
          ]}
        />
      </ScrollView>
      <ChartActionBar kind="spot" onBuy={() => goTrade("buy")} onSell={() => goTrade("sell")} />
    </ChartFrame>
  );
}
