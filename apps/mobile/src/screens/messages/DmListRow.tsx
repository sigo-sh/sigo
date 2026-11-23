// Chats 列表里的私信一行（ADR-0252 §10 / §6，SIGLA-2135 / 2140）：对方头像 / 名字 / 最后一条预览 / 时间 / 未读数，
// 置顶与静音带小图标；左滑置顶 / 静音 / 删除（清空记录，删除前二次确认）。版式与 Bot 行同档。
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { conversationUnreadHint, conversationUnreadLabel } from "@sigla/conversation-store";
import { useInboxEntryMuted, type InboxEntryView } from "@sigla/social";
import { inboxEntryUnreadCount } from "@sigla/social/shell";

import { formatListTimestamp } from "../../platform/format/listTimestamp";
import { useDmPeer } from "../../platform/social/useDmPeer";
import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Icon, SwipeActions, useConfirmDestructive } from "../../ui";
import { UserAvatar } from "../users/UserAvatar";
import { UnreadBadge } from "./UnreadBadge";

export function DmListRow({
  entry,
  onPress,
  onPin,
  onMute,
  onDelete,
}: {
  readonly entry: InboxEntryView;
  readonly onPress: () => void;
  readonly onPin: () => void;
  readonly onMute: () => void;
  /** 清空记录（只隐藏本人的历史；新消息到达会话重新出现）。 */
  readonly onDelete: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const confirm = useConfirmDestructive();
  const peerId = entry.peerId ?? "";
  const peer = useDmPeer(peerId);
  // 消息请求不计未读（SIGLA-2137）
  const unread = inboxEntryUnreadCount(entry);
  const pinned = entry.pinnedAt !== null;
  // 静音按到期判，到期那一刻图标与左滑文案自己恢复（SIGLA-2143）
  const muted = useInboxEntryMuted(entry);
  // 未读样式按通知级别选（ADR-0281 §6）：私信只有 all / none，静音映射为 none；all 档显示数字（99+，SIGLA-2332）。
  const hint = conversationUnreadHint({
    notify: muted ? "none" : "all",
    unreadCount: unread,
    mentionCount: 0,
  });
  const badge = conversationUnreadLabel(hint);
  const showsUnread = hint.kind !== "none";
  const timeLabel =
    entry.lastMessageAt === null
      ? null
      : formatListTimestamp({
          iso: entry.lastMessageAt,
          locale: i18n.locale,
          yesterdayLabel: t`Yesterday`,
        });
  const label = showsUnread ? `${peer.name} · ${t`Unread`}` : peer.name;
  return (
    <SwipeActions
      testID={`dm-row-${peerId}-swipe`}
      actions={[
        {
          key: "pin",
          label: pinned ? t`Unpin` : t`Pin`,
          icon: pinned ? "pin" : "pin-outline",
          tone: "info",
          onPress: onPin,
        },
        {
          key: "mute",
          label: muted ? t`Unmute` : t`Mute`,
          icon: muted ? "notifications-outline" : "notifications-off-outline",
          tone: "info",
          onPress: onMute,
        },
        {
          key: "clear",
          label: t`Clear`,
          icon: "trash-outline",
          tone: "short",
          onPress: () =>
            confirm({
              message: t`This clears the conversation for you only. The other person keeps their history.`,
              confirmLabel: t`Clear history`,
              onConfirm: onDelete,
            }),
        },
      ]}
    >
      <Pressable
        testID={`dm-row-${peerId}`}
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        className="flex-row items-start gap-[12px] bg-background px-[16px] pt-[10px]"
      >
        {peer.user === undefined ? (
          <View className="size-[52px] rounded-full bg-fill-2" />
        ) : (
          <UserAvatar avatar={peer.user.avatar} size={52} />
        )}
        <View className="min-w-0 flex-1 gap-[2px] pb-[10px]">
          <View className="flex-row items-center gap-[6px]">
            {pinned && (
              <Icon
                testID={`dm-row-${peerId}-pinned`}
                accessibilityLabel={t`Pinned`}
                name="pin"
                size={13}
                color={colors.text3}
              />
            )}
            <Text numberOfLines={1} className="shrink flex-1 text-title font-bold text-foreground">
              {peer.name}
            </Text>
            {muted && (
              <Icon
                testID={`dm-row-${peerId}-muted`}
                accessibilityLabel={t`Muted`}
                name="notifications-off-outline"
                size={13}
                color={colors.text3}
              />
            )}
            {timeLabel !== null && (
              <Text testID={`dm-row-${peerId}-time`} className="text-label text-text-3">
                {timeLabel}
              </Text>
            )}
          </View>
          <View className="min-h-[38px] flex-row items-start gap-[8px]">
            <Text
              testID={`dm-row-${peerId}-preview`}
              numberOfLines={2}
              className="min-w-0 flex-1 text-body text-muted-foreground"
            >
              {entry.lastMessageUnsent
                ? t({ message: "Message unsent", context: "conversation-preview" })
                : (entry.preview ?? (entry.lastMessageHasImage === true ? t`Photo` : ""))}
            </Text>
            {badge !== null && <UnreadBadge testID={`dm-row-${peerId}-unread`} label={badge} />}
          </View>
        </View>
      </Pressable>
    </SwipeActions>
  );
}
