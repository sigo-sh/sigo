import { useEffect, type JSX, type ReactNode } from "react";
import { View } from "react-native";
import { I18nProvider } from "@lingui/react";

import {
  useCoreEvmTransferFlowHydrated,
  useDepositFlowHydrated,
  useWithdrawalFlowHydrated,
} from "@sigla/funds";
import { useMarketSelectorPreferencesHydrated } from "@sigla/market-selector";
import { useTradeSettingsHydrated } from "@sigla/trade-settings";

import { i18n } from "../platform/i18n/i18n";
import { useMobileLocaleStore } from "../platform/i18n/localeStore";
import { TransDefaultComponent } from "../platform/i18n/transDefaultComponent";
import { markStartup } from "../platform/startup/startupTrace";
import { useAppFonts } from "../platform/theme/fonts";
import { useMobileThemeHydrated } from "../platform/theme/themeState";
import { Spinner } from "../ui";

/** 等待全部异步本地偏好恢复，再放行可交互导航树。 */
export function MobileBootstrapProvider({
  children,
}: {
  readonly children: ReactNode;
}): JSX.Element {
  const localeHydrated = useMobileLocaleStore((state) => state.hydrated);
  const tradeSettingsHydrated = useTradeSettingsHydrated();
  const marketSelectorHydrated = useMarketSelectorPreferencesHydrated();
  // 主题偏好也进这道门（SIGLA-520）：持久值读回前放行导航树，就会先以错误主题闪一帧。
  const themeHydrated = useMobileThemeHydrated();
  // 设计稿字体（Hanken Grotesk / JetBrains Mono）也进同一道门：字体是异步装载的，先放行会以
  // 系统 SF 渲染一帧再整屏跳字形。
  const fontsLoaded = useAppFonts();
  // 进行中的 Deposit Flow 也进这道门（ADR-0155）：kv-store 是异步的，恢复前充值屏会先闪表单，
  // embedded 自动桥也会在「看不见上一笔入账中」的空档里放行，新桥顶掉未到账的 Flow。
  const depositFlowHydrated = useDepositFlowHydrated();
  // 进行中的 Withdrawal Flow 同理（ADR-0156）：恢复前提现屏会先闪表单，放行同一账户的第二笔提现。
  const withdrawalFlowHydrated = useWithdrawalFlowHydrated();
  // 账户内划转 Flow 同理（ADR-0238）：恢复前划转 sheet 会先闪表单、放行同一账户的第二笔划转。
  const coreEvmTransferFlowHydrated = useCoreEvmTransferFlowHydrated();

  const ready =
    localeHydrated &&
    tradeSettingsHydrated &&
    marketSelectorHydrated &&
    themeHydrated &&
    fontsLoaded &&
    depositFlowHydrated &&
    withdrawalFlowHydrated &&
    coreEvmTransferFlowHydrated;
  // 冷启动打点（SIG-155）：hydration 门放行的时刻。
  useEffect(() => {
    if (ready) markStartup("bootGatePassed");
  }, [ready]);

  if (!ready) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <Spinner />
      </View>
    );
  }

  return (
    <I18nProvider i18n={i18n} defaultComponent={TransDefaultComponent}>
      {children}
    </I18nProvider>
  );
}
