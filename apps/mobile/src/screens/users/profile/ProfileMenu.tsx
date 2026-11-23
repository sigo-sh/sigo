// 他人主页右上「更多」：复制链接 + 屏蔽 / 取消屏蔽（稿 mobile-profile 菜单；举报待治理流程，本版不放）。
import { View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { useUserBlock } from "@sigla/users";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { ActionMenu, Icon, useConfirmDestructive } from "../../../ui";
import { usePublicUserSharing } from "./usePublicUserSharing";

export function ProfileMenu({
  userId,
  username,
  apiOrigin,
  canBlock,
}: {
  readonly userId: string;
  readonly username: string;
  readonly apiOrigin: string | null;
  /** 已登录且身份校验通过才允许屏蔽；访客只有复制链接。 */
  readonly canBlock: boolean;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const sharing = usePublicUserSharing(userId);
  const block = useUserBlock(apiOrigin, userId, canBlock);
  const confirm = useConfirmDestructive();
  const blocked = block.query.data?.isBlocked === true;
  const actions = [
    { key: "copy" as const, label: t`Copy profile link`, systemImage: "doc.on.doc" as const },
    ...(canBlock && block.query.data !== undefined
      ? [
          {
            key: "block" as const,
            label: blocked
              ? i18n._(msg({ message: `Unblock @${ph({ username })}` }))
              : i18n._(msg({ message: `Block @${ph({ username })}` })),
            systemImage: "eye.slash" as const,
          },
        ]
      : []),
  ];
  return (
    <ActionMenu
      title={t`More`}
      testID="public-user-more"
      accessibilityLabel={t`More`}
      actions={actions}
      onAction={(key) => {
        if (key === "copy") {
          void sharing.copy();
          return;
        }
        if (blocked) {
          void block.unblock().catch(() => undefined);
          return;
        }
        confirm({
          message: i18n._(
            msg({
              message: `@${ph({ username })} won’t be able to follow you, and any follow between you is removed.`,
            }),
          ),
          confirmLabel: i18n._(msg({ message: `Block @${ph({ username })}` })),
          onConfirm: () => void block.block().catch(() => undefined),
        });
      }}
    >
      <View className="h-9 w-9 items-center justify-center">
        <Icon name="ellipsis-horizontal" size={20} color={colors.foreground} />
      </View>
    </ActionMenu>
  );
}
