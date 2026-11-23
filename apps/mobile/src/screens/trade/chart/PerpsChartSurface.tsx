// 行情详情屏 · perps 面 —— 只读看盘：原生导航栏（币种块 + star）+ 价格块
// + K 线 + 底部三 tab（盘口/成交/资金费）+ 吸底 CTA（跳 Trade tab 下单）。
// 无 coin param：当前币读 active-market store（同 Trade tab）。业务/派生全在 @sigla/perps headless。
import { ScrollView, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams } from "expo-router";

import { useActiveMarket, usePerpsCandleFeed, type OrderSide } from "@sigla/perps";
import { presetOrderSide } from "@sigla/perps/shell";

import { MarketPickerSheet } from "../../../platform/market-picker/MarketPickerSheet";
import { useMarketPicker } from "../../../platform/market-picker/useMarketPicker";
import { ChartActionBar } from "./ChartActionBar";
import { ChartBottomTabs } from "./ChartBottomTabs";
import { ChartHeader } from "./ChartHeader";
import { perpChartMarketView } from "./chartMarket";
import {
  ChartFrame,
  ChartLoading,
  useOpenTradeFromChart,
  type ChartPresentation,
} from "./ChartPresentation";
import { KlineChart } from "./kline/KlineChart";

export function PerpsChartSurface({ presentation }: { readonly presentation: ChartPresentation }) {
  const market = useActiveMarket();
  const candleFeed = usePerpsCandleFeed();
  const openTrade = useOpenTradeFromChart(presentation);
  const picker = useMarketPicker({ keepSurface: true });
  const params = useLocalSearchParams<{ recentTradesFixture?: string }>();
  const recentTradesFailureFixture = __DEV__ && params.recentTradesFixture === "failed-recovery";

  if (market === undefined) return <ChartLoading presentation={presentation} />;

  // CTA：预设方向（写共享 draft）+ 落 Trade tab（本屏不嵌下单；sheet 呈现由持有者整栈收起）。
  const goTrade = (side: OrderSide) => {
    presetOrderSide(side);
    openTrade();
  };

  return (
    // 顶部归原生导航栏（价格块不滚，整屏排在栏下）；屏底安全区由 BottomActionBar 自管（sheet 内归原生）；下架市场不出栏，push 屏改由 SafeAreaView 让出 home indicator，sheet 内原生已让、不再垫。
    <ChartFrame presentation={presentation}>
      <ChartHeader
        market={market}
        presentation={presentation}
        onPicker={() => void picker.open()}
      />
      <MarketPickerSheet picker={picker} />
      <ScrollView className="flex-1">
        {market.isTradable ? (
          <KlineChart market={perpChartMarketView(market)} candleFeed={candleFeed} />
        ) : (
          <View className="h-[340px]" />
        )}
        <ChartBottomTabs market={market} recentTradesFailureFixture={recentTradesFailureFixture} />
      </ScrollView>
      {/* 下架市场不再接受任何新订单：不给跳去下单的 CTA（SIGLA-863）。 */}
      {market.isTradable ? (
        <ChartActionBar kind="perp" onBuy={() => goTrade("buy")} onSell={() => goTrade("sell")} />
      ) : presentation.kind === "push" ? (
        <SafeAreaView edges={["bottom"]} />
      ) : null}
    </ChartFrame>
  );
}
