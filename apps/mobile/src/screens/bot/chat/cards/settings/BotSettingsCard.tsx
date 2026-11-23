// 「打开设置」卡（SIGLA-1934，ADR-0234 决策 3，`show_setting`）：标题是该设置项的名称 + chevron，点按经 `botCardHref` push 对应
// overlay（返回回到聊天）。卡上只有 target，路由只在映射处翻译；映射不出（不该出现）就不可点。
import { useLingui } from "@lingui/react/macro";

import type { SettingsCard, SettingsTarget } from "@sigla/bot";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { ChatAssetCard, Icon } from "../../../../../ui";
import { botCardHref } from "../botCardHref";
import { useOpenBotCard } from "../useOpenBotCard";

function useSettingsTargetTitle(): (target: SettingsTarget) => string {
  const { t } = useLingui();
  return (target) => {
    switch (target) {
      case "settings":
        return t({ message: "Settings", context: "bot-settings-card" });
      case "account":
        return t({ message: "Account", context: "bot-settings-card" });
      case "security":
        return t({ message: "Security & privacy", context: "bot-settings-card" });
      case "general":
        return t({ message: "General", context: "bot-settings-card" });
      case "trading":
        return t({ message: "Trading", context: "bot-settings-card" });
      case "bot":
        return t({ message: "Bot settings", context: "bot-settings-card" });
      case "bot.trading":
        return t({ message: "Bot trading access", context: "bot-settings-card" });
      case "bot.models":
        return t({ message: "Models", context: "bot-settings-card" });
      case "bot.usage":
        return t({ message: "Usage", context: "bot-settings-card" });
      case "bot.profile":
        return t({ message: "Profile", context: "bot-settings-card" });
    }
  };
}

export function BotSettingsCard({ card }: { card: SettingsCard }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const titleOf = useSettingsTargetTitle();
  const openCard = useOpenBotCard();
  const route = botCardHref({ kind: "settings", target: card.target });
  return (
    <ChatAssetCard
      testID={`bot-card-core.settings:${card.target}`}
      leading={<Icon name="settings-outline" size={18} color={colors.text3} />}
      title={titleOf(card.target)}
      subtitle={t`Open in Settings`}
      {...(route === null
        ? {}
        : { onPress: () => openCard(route), accessibilityHint: t`Opens in Sigla` })}
    />
  );
}
