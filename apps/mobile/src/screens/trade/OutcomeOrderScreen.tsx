// Outcome 全屏下单页的壳（SIGLA-2168）：push 自详情页 Buy Yes / Buy No 的全屏 modal 路由。
// 本件只做「活跃 outcome 市场解析 + 票据 Provider + 加载 / 失效出口」，版面与业务在
// `outcome/OutcomeOrderPanel`（与 Pro 交易面同一份票据内核）。
import { Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Trans, useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { useActiveOutcomeMarket } from "@sigla/outcome";

import { useAuthedAddress } from "../../platform/auth/AuthGate";
import { ScreenDemandBoundary } from "../../platform/navigation/ScreenDemandBoundary";
import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { ScreenErrorBoundary } from "../../platform/navigation/ScreenErrorBoundary";
import { IconButton, LoadingPanel, Screen } from "../../ui";
import { OutcomeOrderPanel } from "./outcome/OutcomeOrderPanel";
import { OutcomeOrderTicketProvider } from "./OutcomeOrderTicketContext";

export function OutcomeOrderScreen() {
  return (
    <ScreenErrorBoundary scope="outcome-order">
      <ScreenDemandBoundary>
        <Screen surface="plain" testID="outcome-order-screen">
          <OutcomeOrderResolver />
        </Screen>
      </ScreenDemandBoundary>
    </ScreenErrorBoundary>
  );
}

function OutcomeOrderResolver() {
  const { t } = useLingui();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const address = useAuthedAddress();
  const { market, loading } = useActiveOutcomeMarket(useScreenDemand());
  const closeScreen = (): void => {
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)/trade");
  };

  if (loading) {
    return (
      <View className="flex-1" style={{ paddingTop: insets.top + 8 }}>
        <CloseRow onClose={closeScreen} />
        <LoadingPanel testID="outcome-order-loading" fill label={t`Loading outcome market…`} />
      </View>
    );
  }

  if (market === undefined) {
    return (
      <View className="flex-1" style={{ paddingTop: insets.top + 8 }}>
        <CloseRow onClose={closeScreen} />
        <View
          testID="outcome-order-unavailable"
          className="flex-1 items-center justify-center px-8"
        >
          <Text
            accessibilityRole="alert"
            className="text-center text-body font-bold text-foreground"
          >
            <Trans>This outcome market is unavailable.</Trans>
          </Text>
        </View>
      </View>
    );
  }

  return (
    <OutcomeOrderTicketProvider market={market} address={address}>
      <OutcomeOrderPanel market={market} />
    </OutcomeOrderTicketProvider>
  );
}

function CloseRow({ onClose }: { readonly onClose: () => void }) {
  const { t } = useLingui();
  return (
    <View className="flex-row justify-end px-gutter">
      <IconButton
        name="close"
        tone="strong"
        size={44}
        accessibilityLabel={t({ message: "Close", context: "dialog-action" })}
        onPress={onClose}
        testID="outcome-order-close"
      />
    </View>
  );
}
