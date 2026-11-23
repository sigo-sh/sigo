// 私信页头部的「⋯」会话菜单（SIGLA-2148 定稿 / SIGLA-2150，稿 `mobile-dm-sheet-menu`）：
// View profile / 静音三档 / Clear history / Block @handle / Report @handle；危险项红字，点了都先确认。
// 原生 pull-down 菜单没有二级子菜单，三档静音拍平（与 web 一致）；已静音时只给 Unmute。
import { View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { DmMuteDuration } from "@sigla/social";

import { useThemeColors } from "../../platform/theme/useThemeColors";
import { ActionMenu, Icon, type ActionMenuAction } from "../../ui";

type ConversationAction =
  "profile" | "mute-1h" | "mute-8h" | "mute-forever" | "unmute" | "clear" | "block" | "report";

export function DmConversationMenu({
  handle,
  muted,
  onViewProfile,
  onMute,
  onClearHistory,
  onBlock,
  onReport,
}: {
  /** `@leo`；没有用户名时退回显示名。 */
  readonly handle: string;
  readonly muted: boolean;
  readonly onViewProfile: () => void;
  readonly onMute: (duration: DmMuteDuration | null) => void;
  readonly onClearHistory: () => void;
  readonly onBlock: () => void;
  readonly onReport: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const actions: ActionMenuAction<ConversationAction>[] = [
    {
      key: "profile",
      label: t`View profile`,
      systemImage: "person.crop.circle",
    },
    ...(muted
      ? [{ key: "unmute" as const, label: t`Unmute`, systemImage: "bell.slash" as const }]
      : [
          {
            key: "mute-1h" as const,
            label: t`Mute for 1 hour`,
            systemImage: "bell.slash" as const,
          },
          {
            key: "mute-8h" as const,
            label: t`Mute for 8 hours`,
            systemImage: "bell.slash" as const,
          },
          {
            key: "mute-forever" as const,
            label: t`Mute forever`,
            systemImage: "bell.slash" as const,
          },
        ]),
    {
      key: "clear",
      label: t`Clear history`,
      systemImage: "trash",
      tone: "short",
    },
    {
      key: "block",
      label: i18n._(msg({ message: `Block ${ph({ handle })}` })),
      systemImage: "minus.circle",
      tone: "short",
    },
    {
      key: "report",
      label: i18n._(msg({ message: `Report ${ph({ handle })}` })),
      systemImage: "exclamationmark.triangle",
      tone: "short",
    },
  ];
  return (
    <ActionMenu
      title={t`Conversation actions`}
      actions={actions}
      testID="dm-conversation-menu"
      accessibilityLabel={t`Conversation actions`}
      onAction={(key) => {
        switch (key) {
          case "profile":
            onViewProfile();
            break;
          case "mute-1h":
            onMute("1h");
            break;
          case "mute-8h":
            onMute("8h");
            break;
          case "mute-forever":
            onMute("forever");
            break;
          case "unmute":
            onMute(null);
            break;
          case "clear":
            onClearHistory();
            break;
          case "block":
            onBlock();
            break;
          case "report":
            onReport();
            break;
        }
      }}
    >
      <View className="h-9 w-9 items-center justify-center">
        <Icon name="ellipsis-horizontal" size={20} color={colors.foreground} />
      </View>
    </ActionMenu>
  );
}
