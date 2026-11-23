// 群页头部 ⋯ 菜单（SIGLA-2334，稿 `mobile-group` 的 UIMenu）：Group settings（成员）· Copy link · Report group…（已登录）·
// Leave group（成员，先过系统确认）。访客只有 ⋯（Copy link + 已登录的 Report group…）；未登录 ⋯ 里只有 Copy link（SIGLA-2335 遗留）。
import { View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import * as Clipboard from "expo-clipboard";

import { notify } from "../../../platform/feedback/feedback";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { ActionMenu, Icon, type ActionMenuAction } from "../../../ui";
import { groupPageUrl } from "./groupSiteLink";
import { useGroupAlert } from "./settings/groupSettingsAlert";

type GroupMenuAction = "settings" | "copy" | "report" | "leave";

export function GroupHeaderMenu({
  groupId,
  groupName,
  privateGroup,
  member,
  owner,
  signedIn,
  onOpenSettings,
  onChooseOwner,
  onReport,
  onLeave,
}: {
  readonly groupId: string;
  readonly groupName: string;
  readonly privateGroup: boolean;
  /** 是本群成员（有角色）：多 Group settings 与 Leave group。 */
  readonly member: boolean;
  /** owner 不能直接离开：先转让（稿 `leave-owner`：Choose → Members）。 */
  readonly owner: boolean;
  readonly signedIn: boolean;
  readonly onOpenSettings: () => void;
  readonly onChooseOwner: () => void;
  readonly onReport: () => void;
  readonly onLeave: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const alert = useGroupAlert();
  const actions: ActionMenuAction<GroupMenuAction>[] = [
    ...(member
      ? [{ key: "settings" as const, label: t`Group settings`, systemImage: "gearshape" as const }]
      : []),
    { key: "copy", label: t`Copy link`, systemImage: "doc.on.doc" },
    ...(signedIn
      ? [
          {
            key: "report" as const,
            label: t`Report group…`,
            systemImage: "exclamationmark.circle" as const,
            tone: "short" as const,
          },
        ]
      : []),
    ...(member
      ? [
          {
            key: "leave" as const,
            label: t`Leave group`,
            systemImage: "minus.circle" as const,
            tone: "short" as const,
          },
        ]
      : []),
  ];
  return (
    <ActionMenu
      title={t`Group actions`}
      actions={actions}
      testID="group-header-menu"
      accessibilityLabel={t`More`}
      onAction={(key) => {
        if (key === "settings") onOpenSettings();
        else if (key === "copy")
          void Clipboard.setStringAsync(groupPageUrl(groupId)).then(
            () => notify(t`Link copied.`),
            () => notify(t`Couldn’t copy the link.`, "error"),
          );
        else if (key === "report") onReport();
        else if (owner)
          alert.confirm({
            title: t`Transfer ownership first`,
            body: i18n._(
              msg({
                message: `You own ${ph({ name: groupName })}. Make another member the owner before you leave, or dissolve the group.`,
              }),
            ),
            confirmLabel: t`Choose`,
            onConfirm: onChooseOwner,
          });
        else
          alert.confirm({
            title: i18n._(msg({ message: `Leave ${ph({ name: groupName })}?` })),
            body: privateGroup
              ? t`You’ll need a new invite link to join again.`
              : t`You can join again anytime.`,
            confirmLabel: t`Leave`,
            destructive: true,
            onConfirm: onLeave,
          });
      }}
    >
      <View className="h-9 w-9 items-center justify-center">
        <Icon name="ellipsis-horizontal" size={20} color={colors.foreground} />
      </View>
    </ActionMenu>
  );
}
