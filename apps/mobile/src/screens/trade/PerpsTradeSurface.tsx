// 安全区与 mode tab 归 `TradeScreen`（屏级 chrome，不随 kind 重挂）；本组件从 tabs 下方起渲染。
import { useCallback, useRef } from "react";
import { View, type LayoutChangeEvent } from "react-native";
import { Trans } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useActiveMarket } from "@sigla/perps";
import { useActiveLiveDeployments, useLiveDeploymentOn } from "@sigla/strategy";

import { useAuthedAddress } from "../../platform/auth/AuthGate";
import { MarketPickerSheet } from "../../platform/market-picker/MarketPickerSheet";
import { useMarketPicker } from "../../platform/market-picker/useMarketPicker";
import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { ScrollViewportProvider } from "../../platform/navigation/ScrollViewport";
import { TabBarSpacer } from "../../platform/navigation/TabBarSpacer";
import { useTabScrollToTopScrollView } from "../../platform/navigation/tabScrollToTop";
import { useRegisterTradePositionsScrollTarget } from "../../platform/navigation/tradePositionsScrollIntent";
import {
  Callout,
  FormScrollView,
  LoadingPanel,
  Sheet,
  useSheet,
  type FormScrollViewRef,
} from "../../ui";
import { useBotOwnerSession } from "../bot/useBotOwnerSession";
import { MarketGroupCard } from "../messages/group/MarketGroupCard";
import { DelistedMarketBanner } from "./market-data/DelistedMarketBanner";
import { Hip3DeployerDisclaimer } from "./market-data/Hip3DeployerDisclaimer";
import { Hip3MarketBanner } from "./market-data/Hip3MarketBanner";
import { MarketHeader } from "./market-data/MarketHeader";
import { PerpsOrderBookPanel } from "./market-data/order-book/PerpsOrderBookPanel";
import type { BookColumnBudget } from "./market-data/order-book/useBookColumnBudget";
import { OrderForm } from "./order-form/OrderForm";
import { PerpsOrderTicketProvider } from "./PerpsOrderTicketContext";
import { PositionsOrdersPanel } from "./positions/PositionsOrdersPanel";
import { TradeSettingsSheet } from "./TradeSettingsSheet";

export function PerpsTradeSurface({
  /** 两列高度预算由 `TradeScreen` 持有：切 kind 不重新测量，盘口不退回骨架。 */
  budget: { columnBudget, onViewportLayout, onOrderFormLayout },
}: {
  readonly budget: BookColumnBudget;
}) {
  const market = useActiveMarket();
  const router = useRouter();
  const address = useAuthedAddress();
  const picker = useMarketPicker();
  // 交易设置 sheet 由交易面自持（ADR-0233，SIGLA-1917），与选币 sheet 同级。
  const settingsSheet = useSheet();
  // 二次点击 trade tab 回顶（SIGLA-605）。perps / spot 两个面二选一挂载 ⇒ 同一时刻 trade 槽里只有
  // 当前这一个。容器是 `FormScrollView`（滚动容器不是列表），故用 `scrollTo` 而不是 `scrollToOffset`。
  const scrollRef = useTabScrollToTopScrollView<FormScrollViewRef>("trade");

  // Home 持仓入口行跳 Trade 并定位持仓面板（SIGLA-786）：面板自己的 y 在 `FormScrollView` 内容里
  // 随下单卡/盘口高度变化，量不到就退回 0（等价于回顶，不比不接线更差）。
  const positionsPanelY = useRef(0);
  const onPositionsPanelLayout = useCallback((event: LayoutChangeEvent) => {
    positionsPanelY.current = event.nativeEvent.layout.y;
  }, []);
  const scrollToPositions = useCallback(() => {
    scrollRef.current?.scrollTo({ y: positionsPanelY.current, animated: true });
  }, [scrollRef]);
  useRegisterTradePositionsScrollTarget(scrollToPositions);
  // 名下活跃的实盘策略部署（SIGLA-2055）：当前币有它在跑时行情头下提示，Strategy 面里逐个列出
  const session = useBotOwnerSession();
  const demand = useScreenDemand();
  const liveDeployments = useActiveLiveDeployments(session, demand);
  const liveOnCoin = useLiveDeploymentOn(session, demand, market?.coin ?? null);

  if (market === undefined) {
    return <LoadingPanel fill />;
  }

  return (
    <PerpsOrderTicketProvider market={market} address={address}>
      <View className="flex-1">
        {market.isMainDex ? null : <Hip3MarketBanner market={market} />}
        {market.isMainDex ? null : <Hip3DeployerDisclaimer market={market} />}
        <MarketHeader
          market={market}
          onPicker={() => void picker.open()}
          onChart={() => router.navigate("/chart")}
          onSettings={() => void settingsSheet.present()}
        />
        {liveOnCoin === null ? null : <LiveStrategyCallout coin={market.coin} />}
        <MarketPickerSheet picker={picker} />
        {/* large：接近全屏（同 Routine 表单），content 档顶上留太多交易面 */}
        <Sheet controller={settingsSheet} size="large" testID="trade-settings-native-sheet">
          <TradeSettingsSheet />
        </Sheet>
        {market.isTradable ? null : <DelistedMarketBanner />}
        {/* 下单卡在屏幕中下部，键盘升起即被遮（此前这里是裸 ScrollView，零避让）。
            FormScrollView 自带键盘避让（iOS RN 原生 inset / Android keyboard-controller，ADR-0253）。 */}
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
              {/* 下架市场 HL 不再接受任何新订单、盘口恒空（l2Book levels `[[],[]]`）：盘口 + 下单卡整块
                不渲染（镜像官方「整块清空」），提示走上方横幅。只撤下单卡会让盘口列失去高度权威、
                冷启深链时永远停在骨架（SIGLA-863）。 */}
              {market.isTradable ? (
                /* items-start：下单卡不被拉伸成盘口的高度，量到的才是卡片自己的高度（跟随的输入）。 */
                <View className="flex-row items-start gap-3 px-gutter pt-3">
                  <PerpsOrderBookPanel market={market} availableHeight={columnBudget} />
                  <OrderForm market={market} onLayout={onOrderFormLayout} />
                </View>
              ) : null}
              {/* 群卡在盘口 / 下单两列之下、持仓与挂单之前（ADR-0284 §3）；滚进屏幕才拉取。 */}
              <MarketGroupCard market={`perp:${market.coin}`} testID="perps-market-group-card" />
              <View onLayout={onPositionsPanelLayout}>
                <PositionsOrdersPanel address={address} liveDeployments={liveDeployments} />
              </View>
              <TabBarSpacer />
            </FormScrollView>
          )}
        </ScrollViewportProvider>
      </View>
    </PerpsOrderTicketProvider>
  );
}

/** 该币有实盘策略部署在跑（运行中 + 暂停中）：手动交易会干扰策略，只提示、不拦截下单（spec §11.5）。 */
function LiveStrategyCallout({ coin }: { readonly coin: string }) {
  return (
    <View className="px-gutter pb-2 pt-1">
      <Callout tone="warning" size="sm" testID="trade-live-strategy-callout">
        <Trans>A live strategy is running on {coin}. Manual trades can interfere with it.</Trans>
      </Callout>
    </View>
  );
}
