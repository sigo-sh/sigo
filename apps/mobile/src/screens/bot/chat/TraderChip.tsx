// 交易员地址卡的 chip（SIGLA-2088 ← SIGLA-2090 交接，SIGLA-2108 起 userId 可选）：输入栏上方待发附件 + 线程回放里用户消息上方。
// 显示 昵称 / @用户名 / 短地址：昵称与用户名按附件里的 `userId` 回查公开资料（展示数据，不进模型）；
// 匿名地址没有 userId，查不到（未命名 / 已注销 / 离线）也退回只显示短地址。附件本身只有 address + 可选 userId，没有任何数字。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { shortenAddress } from "@sigla/shared-kernel";
import { usePublicUserProfile } from "@sigla/users";

import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { publicUserSource } from "../../../platform/users/publicUserSource";
import { Icon } from "../../../ui";

export function TraderChip({
  userId,
  address,
  onRemove,
  testID,
}: {
  readonly userId?: string;
  readonly address: string;
  /** 给了就带 ×（待发附件可撤）；回放里不给。 */
  readonly onRemove?: () => void;
  readonly testID?: string;
}) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const profile = usePublicUserProfile(publicUserSource(), userId ?? "", userId !== undefined).data;
  const short = shortenAddress(address);
  const label =
    profile === undefined ? short : `${profile.displayName ?? `@${profile.username}`} · ${short}`;
  return (
    <View
      testID={testID}
      className="max-w-full flex-row items-center gap-1.5 self-start rounded-full bg-fill-2 py-1 pl-2.5 pr-2"
    >
      <Icon name="person-outline" size={13} color={colors.mutedForeground} />
      <Text numberOfLines={1} className="shrink text-label text-foreground">
        {label}
      </Text>
      {onRemove !== undefined && (
        <Pressable
          testID={testID === undefined ? undefined : `${testID}-remove`}
          accessibilityRole="button"
          accessibilityLabel={t`Remove`}
          onPress={onRemove}
          hitSlop={8}
        >
          <Icon name="close" size={14} color={colors.mutedForeground} />
        </Pressable>
      )}
    </View>
  );
}
