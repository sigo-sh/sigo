// 安全区与 mode tab 归 `TradeScreen`（屏级 chrome，不随 kind 重挂）；本组件从 tabs 下方起渲染。
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useActiveSpotMarket, useSpotMarkets } from "@sigla/spot";
import { useActiveLiveDeployments } from "@sigla/strategy";

import { useAuthedAddress } from "../../platform/auth/AuthGate";
import { MarketPickerSheet } from "../../platform/market-picker/MarketPickerSheet";
import { useMarketPicker } from "../../platform/market-picker/useMarketPicker";
import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { ScrollViewportProvider } from "../../platform/navigation/ScrollViewport";
import { TabBarSpacer } from "../../platform/navigation/TabBarSpacer";
import { useTabScrollToTopScrollView } from "../../platform/navigation/tabScrollToTop";
import {
  FormScrollView,
  LoadingPanel,
  Sheet,
  StatePanel,
  useSheet,
  type FormScrollViewRef,
} from "../../ui";
import { useBotOwnerSession } from "../bot/useBotOwnerSession";
import { MarketGroupCard } from "../messages/group/MarketGroupCard";
import { SpotOrderBookPanel } from "./market-data/order-book/SpotOrderBookPanel";
import type { BookColumnBudget } from "./market-data/order-book/useBookColumnBudget";
import { SpotMarketHeader } from "./market-data/SpotMarketHeader";
import { SpotBalancesOrdersPanel } from "./spot/SpotBalancesOrdersPanel";
import { SpotOrderForm } from "./spot/SpotOrderForm";
import { SpotOrderTicketProvider } from "./spot/SpotOrderTicketProvider";
import { TradeSettingsSheet } from "./TradeSettingsSheet";

/** 当前网络找不到该现货市场：可重试（universe 可能只是还没读到）。 */
function SpotUnknownMarket({ onRetry }: { readonly onRetry: () => void }) {
  const { t } = useLingui();
  return (
    <StatePanel
      testID="spot-trade-unknown-market"
      fill
      message={t`This spot market is unavailable on the current network.`}
      onRetry={onRetry}
    />
  );
}

export function SpotTradeSurface({
  /** 两列高度预算由 `TradeScreen` 持有：切 kind 不重新测量，盘口不退回骨架。 */
  budget: { columnBudget, onViewportLayout, onOrderFormLayout },
}: {
  readonly budget: BookColumnBudget;
}) {
  const router = useRouter();
  const market = useActiveSpotMarket(useScreenDemand());
  const demand = useScreenDemand();
  const universe = useSpotMarkets(demand);
  const address = useAuthedAddress();
  const picker = useMarketPicker();
  // 交易设置 sheet 由交易面自持（ADR-0233，SIGLA-1917），与选币 sheet 同级。
  const settingsSheet = useSheet();
  // 同 PerpsTradeSurface：二次点击 trade tab 回顶（SIGLA-605），容器是 `FormScrollView` ⇒ 走 `scrollTo`。
  const scrollRef = useTabScrollToTopScrollView<FormScrollViewRef>("trade");
  const { t } = useLingui();
  // 名下活跃的实盘策略部署（SIGLA-2055）：Strategy 面是账户级，现货屏同样列出（实盘只跑永续，现货屏不出提示）
  const liveDeployments = useActiveLiveDeployments(useBotOwnerSession(), demand);

  if (market === undefined) {
    const isLoading = universe.isLoading || (!universe.isError && universe.markets.length === 0);
    if (!isLoading) return <SpotUnknownMarket onRetry={universe.refetch} />;
    return <LoadingPanel testID="spot-trade-loading" fill label={t`Loading spot market…`} />;
  }

  return (
    <SpotOrderTicketProvider key={market.wsCoin} market={market} address={address}>
      <View testID="trade-surface-spot" className="flex-1">
        <SpotMarketHeader
          market={market}
          onPicker={() => void picker.open()}
          onChart={() => router.navigate("/chart")}
          onSettings={() => void settingsSheet.present()}
        />
        <MarketPickerSheet picker={picker} />
        {/* large：接近全屏（同 Routine 表单），content 档顶上留太多交易面 */}
        <Sheet controller={settingsSheet} size="large" testID="trade-settings-native-sheet">
          <TradeSettingsSheet />
        </Sheet>
        {/* 同 PerpsTradeSurface：下单卡被键盘遮，滚动容器接 keyboard-controller 避让。 */}
        <ScrollViewportProvider onLayout={onViewportLayout}>
          {(scroll) => (
            <FormScrollView
              ref={scrollRef}
              className="flex-1"
              contentContainerClassName="pb-6"
              onLayout={scroll.onLayout}
              onScroll={scroll.onScroll}
              scrollEventThrottle={160}
            >
              {/* items-start：下单卡不被拉伸成盘口的高度，量到的才是卡片自己的高度（跟随的输入）。 */}
              <View
                testID="spot-trade-primary"
                className="flex-row items-start gap-3 px-gutter pt-3"
              >
                <SpotOrderBookPanel market={market} availableHeight={columnBudget} />
                <SpotOrderForm market={market} onLayout={onOrderFormLayout} />
              </View>
              {/* 群卡在盘口 / 下单两列之下、余额与挂单之前（ADR-0284 §3）。 */}
              <MarketGroupCard market={`spot:${market.tokenId}`} testID="spot-market-group-card" />
              <SpotBalancesOrdersPanel address={address} liveDeployments={liveDeployments} />
              <TabBarSpacer />
            </FormScrollView>
          )}
        </ScrollViewportProvider>
      </View>
    </SpotOrderTicketProvider>
  );
}
