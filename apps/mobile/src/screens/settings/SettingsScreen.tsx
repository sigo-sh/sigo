import { ScrollView, Text } from "react-native";
import { useLingui } from "@lingui/react/macro";
import Constants from "expo-constants";
import { useRouter } from "expo-router";

import { useBots } from "@sigla/bot";
import { useConnections } from "@sigla/connectors";
import { needsAttention } from "@sigla/connectors/shell";

import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { useThemePreference } from "../../platform/theme/themeState";
import { Header, Screen, SettingsGroup, SettingsRow } from "../../ui";
import { useBotOwnerSession } from "../bot/useBotOwnerSession";
import { isGalleryVisible } from "../dev/ui-gallery/galleryGate";
import { LanguagePreferenceRow } from "./LanguagePreferenceRow";
import { NeedsAttentionGroup } from "./NeedsAttentionGroup";
import { SettingsIdentityCard } from "./SettingsIdentityCard";
import { useThemeLabels } from "./useThemeLabels";

/**
 * Settings 根页（SIGLA-2071，稿 `mobile-settings`）：只放全局、低频的入口，一屏放完。
 * 要用户处理的状态顶到「Needs attention」（有事才出现）；身份卡进 Accounts；入口行 Bot · Connections · Security ·
 * Notifications · Appearance · Language · About。Connections 是一级入口（ADR-0335），有连接要重新授权时带红点。移走的设置：隐藏余额 → Portfolio 眼睛；下单确认 → 交易页 Trade settings；单账户设置 → 账户页。
 *
 * 顶栏走原生导航栏（SIGLA-1697），无下边线：grouped 灰底与分组卡片已分层。
 */
export function SettingsScreen() {
  const { t } = useLingui();
  const router = useRouter();
  const demand = useScreenDemand();
  const session = useBotOwnerSession();
  const botCount = useBots(session ?? null, demand).data?.length;
  const connectionsNeedAttention =
    useConnections(session ?? null, demand).data?.some(needsAttention) ?? false;
  const themeLabels = useThemeLabels();
  const theme = useThemePreference();
  const version = Constants.expoConfig?.version;
  // 必须直接写字面量 `process.env.EXPO_PUBLIC_HL_NETWORK`：Expo 只内联该形态。
  const showGallery = isGalleryVisible(
    typeof process.env.EXPO_PUBLIC_HL_NETWORK === "string"
      ? process.env.EXPO_PUBLIC_HL_NETWORK
      : undefined,
  );

  const botSub =
    botCount === undefined
      ? t`Models, usage, trading`
      : botCount === 1
        ? t`1 bot · models, usage, trading`
        : t({ message: `${botCount} bots · models, usage, trading` });

  return (
    <Screen surface="grouped" underHeader testID="settings-screen">
      <Header title={t`Settings`} border={false} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-[24px] px-gutter pb-7 pt-[12px]"
      >
        <NeedsAttentionGroup demand={demand} />
        <SettingsIdentityCard />
        <SettingsGroup>
          <SettingsRow
            label={t`Bot`}
            sub={botSub}
            chevron
            testID="settings-bot-row"
            onPress={() => router.push("/bot-settings")}
          />
          <SettingsRow
            label={t`Connectors`}
            sub={t`Accounts your bots can use`}
            dot={connectionsNeedAttention}
            chevron
            testID="settings-connections-row"
            onPress={() => router.push("/bot-connections")}
          />
          <SettingsRow
            label={t`Security`}
            sub={t`App lock, backup, key protection`}
            chevron
            testID="settings-security-row"
            onPress={() => router.push("/settings-security")}
          />
          <SettingsRow
            label={t`Notifications`}
            chevron
            testID="notifications-row"
            onPress={() => router.push("/notifications")}
          />
          <SettingsRow
            label={t`Appearance`}
            sub={t`Theme, colors, numbers, haptics`}
            value={themeLabels[theme]}
            chevron
            testID="settings-appearance-row"
            onPress={() => router.push("/settings-appearance")}
          />
          <LanguagePreferenceRow />
        </SettingsGroup>
        {(version !== undefined || showGallery) && (
          <SettingsGroup>
            {version !== undefined && (
              <SettingsRow label={t`About`} value={version} testID="version-row" />
            )}
            {/* testnet 包的 Component gallery 入口（ADR-0185 决策 7，SIGLA-1592），mainnet 包不渲染。 */}
            {showGallery && (
              <SettingsRow
                label={t`Component gallery`}
                chevron
                testID="component-gallery-row"
                onPress={() => router.push("/dev/ui")}
              />
            )}
          </SettingsGroup>
        )}
        <Text className="px-5 text-center text-label text-text-3">
          {t`Personal trading agent on Hyperliquid · Non-custodial`}
        </Text>
      </ScrollView>
    </Screen>
  );
}
