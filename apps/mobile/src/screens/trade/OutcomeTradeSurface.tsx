// 安全区与 mode tab 归 `TradeScreen`（屏级 chrome，不随 kind 重挂）；本组件从 tabs 下方起渲染。
// Outcome 交易面：市场头 + 左列盘口 + 右列（结果 / 侧选择 + 下单卡）+ 底部 Positions 面板。
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useActiveOutcomeCoin, useActiveOutcomeMarket } from "@sigla/outcome";

import { useAuthedAddress } from "../../platform/auth/AuthGate";
import { MarketPickerSheet } from "../../platform/market-picker/MarketPickerSheet";
import { outcomeDetailHref } from "../../platform/market-picker/outcomeTradeEntry";
import { useMarketPicker } from "../../platform/market-picker/useMarketPicker";
import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { ScrollViewportProvider } from "../../platform/navigation/ScrollViewport";
import { TabBarSpacer } from "../../platform/navigation/TabBarSpacer";
import {
  useTabScrollToTopScrollView,
  type TabName,
} from "../../platform/navigation/tabScrollToTop";
import { Button, FormScrollView, LoadingPanel, useSheet, type FormScrollViewRef } from "../../ui";
import { MarketGroupCard } from "../messages/group/MarketGroupCard";
import { Hip4DeployerDisclaimer } from "./market-data/Hip4DeployerDisclaimer";
import { OutcomeOrderBookPanel } from "./market-data/order-book/OutcomeOrderBookPanel";
import type { BookColumnBudget } from "./market-data/order-book/useBookColumnBudget";
import { OutcomeMarketHeader } from "./market-data/OutcomeMarketHeader";
import { OutcomeAccountPanel } from "./outcome/OutcomeAccountPanel";
import { OutcomeConvertSheet } from "./outcome/OutcomeConvertSheet";
import { OutcomeOrderForm } from "./outcome/OutcomeOrderForm";
import { OutcomeSelectionPanel } from "./outcome/OutcomeSelectionPanel";
import { OutcomeOrderTicketProvider } from "./OutcomeOrderTicketContext";

export function OutcomeTradeSurface({
  budget: { columnBudget, onViewportLayout, onOrderFormLayout },
  tabScrollToTop = "trade",
}: {
  readonly budget: BookColumnBudget;
  /** 「二次点 tab 回顶」的槽；PRO 路由里传 null（tab 根是 Browse，别抢它的槽）。 */
  readonly tabScrollToTop?: TabName | null;
}) {
  const router = useRouter();
  const slug = useActiveOutcomeCoin();
  const { market, loading } = useActiveOutcomeMarket(useScreenDemand());
  const scrollRef = useTabScrollToTopScrollView<FormScrollViewRef>(tabScrollToTop);
  const address = useAuthedAddress();
  const { t } = useLingui();
  const picker = useMarketPicker();
  const openMarketPicker = () => void picker.open();
  // Convert 抽屉归本面（ADR-0233）：控制器恒在，`<OutcomeConvertSheet>` 只在有可交易市场的分支里声明，
  // 市场失效即随分支卸载（按取消结算）。
  const convertSheet = useSheet();

  // 选币 sheet 在三态之外声明一次：开着时市场加载 / 解析态翻转不会把它连同分支一起卸载（请求被取消）。
  let content: ReactNode;
  if (loading) {
    content = (
      <LoadingPanel testID="outcome-trade-loading" fill label={t`Loading outcome market…`} />
    );
  } else if (market === undefined) {
    // 没选过（slug 为空）与选中的已失效（查不到 / 已结算）同一出口：引导回选币，不停在残留市场上。
    content = (
      <View
        testID={slug === null ? "outcome-trade-empty" : "outcome-trade-unknown-market"}
        className="flex-1 items-center justify-center gap-3 px-8"
      >
        <Text accessibilityRole="alert" className="text-center text-body font-bold text-foreground">
          {slug === null ? (
            <Trans>Select an outcome market to start.</Trans>
          ) : (
            <Trans>This outcome market is unavailable.</Trans>
          )}
        </Text>
        <Button variant="secondary" onPress={openMarketPicker}>
          <Trans>Select market</Trans>
        </Button>
      </View>
    );
  } else {
    content = (
      <OutcomeOrderTicketProvider market={market} address={address}>
        <View testID="trade-surface-outcome" className="flex-1">
          <Hip4DeployerDisclaimer venue={market.slot.venue} />
          <OutcomeMarketHeader
            market={market}
            onPicker={openMarketPicker}
            onConvert={() => void convertSheet.present()}
            onChart={() => router.push(outcomeDetailHref(market.slug))}
          />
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
                <View
                  testID="outcome-trade-primary"
                  className="flex-row items-start gap-3 px-gutter pt-3"
                >
                  <OutcomeOrderBookPanel market={market} availableHeight={columnBudget} />
                  <View className="min-w-0 flex-1 gap-3" onLayout={onOrderFormLayout}>
                    <OutcomeSelectionPanel market={market} />
                    <OutcomeOrderForm market={market} />
                  </View>
                </View>
                {/* 群卡在盘口 / 下单两列之下、账户面板之前（ADR-0284 §3）。 */}
                <MarketGroupCard
                  market={`outcome:${market.slot.outcomeId}`}
                  testID="outcome-market-group-card"
                />
                <OutcomeAccountPanel
                  address={address}
                  market={market}
                  onSellTargetSelected={() => scrollRef.current?.scrollTo({ y: 0, animated: true })}
                />
                <TabBarSpacer />
              </FormScrollView>
            )}
          </ScrollViewportProvider>
          <OutcomeConvertSheet controller={convertSheet} market={market} />
        </View>
      </OutcomeOrderTicketProvider>
    );
  }

  return (
    <>
      {content}
      <MarketPickerSheet picker={picker} />
    </>
  );
}
