// Chats 列表里的群一行（ADR-0281 §1 / §4 / §6，SIGLA-2290）：一个群一个条目，不是每频道一行。
// 版式与 Bot / 私信行同档；未读按通知级别画数字（99+）/ @ 数 / 点（照稿 `mobile-chats-groups`，SIGLA-2332）。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";

import { conversationUnreadHint, conversationUnreadLabel } from "@sigla/conversation-store";
import {
  useInboxMuteClock,
  useRespondGroupInvitation,
  type GroupHeadView,
  type GroupInboxEntryView,
} from "@sigla/social";
import {
  groupInviterLookupId,
  groupInviterNameOf,
  groupLatestMessageAt,
  groupListAvatarOf,
  groupListRowStateOf,
} from "@sigla/social/shell";

import { formatListTimestamp } from "../../platform/format/listTimestamp";
import { useDmPeer } from "../../platform/social/useDmPeer";
import { useThemeColors } from "../../platform/theme/useThemeColors";
import { Button, Icon, SwipeActions, Tag } from "../../ui";
import { GroupListAvatar } from "./GroupListAvatar";
import { UnreadBadge } from "./UnreadBadge";

export function GroupListRow({
  entry,
  head,
  onPress,
  onPin,
}: {
  readonly entry: GroupInboxEntryView;
  readonly head: GroupHeadView | undefined;
  readonly onPress: () => void;
  readonly onPin: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const pinned = entry.pinnedAt !== null;
  // 限时静音到期前按 none（SIGLA-2293），到期那一刻时钟自己走一格。
  const nowMs = useInboxMuteClock([entry]);
  // 行状态（SIGLA-2332）：归档（条目或群头任一）不计新未读、挂 Archived；生效级别 none 挂静音。
  const { notify, quiet, archived, unreadCount, mentionCount } = groupListRowStateOf(
    entry,
    head,
    nowMs,
  );
  // 未读样式按通知级别选（ADR-0281 §6）：all = 数字（99+），mentions = @ 数或点，none = 只显示 @ 数。
  const hint = conversationUnreadHint({ notify, unreadCount, mentionCount });
  const badge = conversationUnreadLabel(hint);
  const showsUnread = hint.kind !== "none";
  const avatar = groupListAvatarOf(head, entry.name);
  const latestAt = head === undefined ? null : groupLatestMessageAt(head);
  const timeLabel =
    latestAt === null
      ? null
      : formatListTimestamp({
          iso: latestAt,
          locale: i18n.locale,
          yesterdayLabel: t`Yesterday`,
        });
  const label = [
    entry.name,
    ...(avatar.official ? [t`Official`] : []),
    ...(showsUnread ? [t`Unread`] : []),
    ...(quiet ? [t`Muted`] : []),
    ...(archived ? [t`Archived`] : []),
  ].join(" · ");
  return (
    <SwipeActions
      testID={`group-row-${entry.groupId}-swipe`}
      actions={[
        {
          key: "pin",
          label: pinned ? t`Unpin` : t`Pin`,
          icon: pinned ? "pin" : "pin-outline",
          tone: "info",
          onPress: onPin,
        },
      ]}
    >
      <Pressable
        testID={`group-row-${entry.groupId}`}
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        className="flex-row items-start gap-[12px] bg-background px-[16px] pt-[10px]"
      >
        <GroupListAvatar view={avatar} size={52} testID={`group-row-${entry.groupId}-avatar`} />
        <View className="min-w-0 flex-1 gap-[2px] pb-[10px]">
          <View className="flex-row items-center gap-[6px]">
            {pinned && (
              <Icon
                testID={`group-row-${entry.groupId}-pinned`}
                accessibilityLabel={t`Pinned`}
                name="pin"
                size={13}
                color={colors.text3}
              />
            )}
            <View className="min-w-0 flex-1 flex-row items-center gap-[5px]">
              <Text numberOfLines={1} className="shrink text-title font-bold text-foreground">
                {entry.name}
              </Text>
              {quiet && (
                <Icon
                  testID={`group-row-${entry.groupId}-muted`}
                  accessibilityLabel={t`Muted`}
                  name="notifications-off-outline"
                  size={13}
                  color={colors.text3}
                />
              )}
              {archived && <Tag>{t`Archived`}</Tag>}
            </View>
            {timeLabel !== null && (
              <Text testID={`group-row-${entry.groupId}-time`} className="text-label text-text-3">
                {timeLabel}
              </Text>
            )}
          </View>
          <View className="min-h-[38px] flex-row items-start gap-[8px]">
            <Text
              testID={`group-row-${entry.groupId}-preview`}
              numberOfLines={2}
              className="min-w-0 flex-1 text-body text-muted-foreground"
            >
              {head?.latest?.preview ?? ""}
            </Text>
            {hint.kind === "dot" && (
              <View
                testID={`group-row-${entry.groupId}-unread`}
                accessibilityLabel={t`Unread`}
                className="mt-[5px] size-[10px] shrink-0 rounded-full bg-primary"
              />
            )}
            {badge !== null && (
              <UnreadBadge
                testID={
                  hint.kind === "mentions"
                    ? `group-row-${entry.groupId}-mentions`
                    : `group-row-${entry.groupId}-count`
                }
                label={badge}
              />
            )}
          </View>
        </View>
      </Pressable>
    </SwipeActions>
  );
}

/**
 * Requests 分区里的群邀请行（ADR-0281 §2，SIGLA-2307；照稿 `mobile-chats-groups-requests`，SIGLA-2332）：
 * 群资料快照（名称 / 图标 / 可见性 / 成员数 / 邀请人）+ 接受 / 拒绝；不计未读、不推送。
 */
export function GroupInviteRow({
  entry,
  onOpen,
}: {
  readonly entry: GroupInboxEntryView;
  readonly onOpen: () => void;
}) {
  const { t, i18n } = useLingui();
  const respond = useRespondGroupInvitation();
  // 邀请快照已有展示名就不现取资料；旧邀请行按 invitedBy 现取，空名（未到 / 临时错误）不画。
  const inviter = useDmPeer(groupInviterLookupId(entry));
  const inviterName = groupInviterNameOf(entry, inviter.name);
  const avatar = groupListAvatarOf({ iconUrl: entry.inviteIconUrl ?? null }, entry.name);
  const visibilityLabel = entry.visibility === "private" ? t`Private group` : t`Public group`;
  const meta = (
    <>
      {visibilityLabel}
      {entry.inviteMemberCount != null && (
        <>
          {" · "}
          <Plural value={entry.inviteMemberCount} one="# member" other="# members" />
        </>
      )}
    </>
  );
  const timeLabel =
    entry.invitedAt == null
      ? null
      : formatListTimestamp({
          iso: entry.invitedAt,
          locale: i18n.locale,
          yesterdayLabel: t`Yesterday`,
        });
  const [pending, setPending] = useState(false);
  const act = (accept: boolean) => {
    if (entry.invitationId == null) return;
    setPending(true);
    void respond(entry.groupId, entry.invitationId, accept).finally(() => setPending(false));
  };
  return (
    <View
      testID={`group-invite-row-${entry.groupId}`}
      className="bg-background px-[16px] pt-[10px]"
    >
      <Pressable
        testID={`group-invite-open-${entry.groupId}`}
        accessibilityRole="button"
        accessibilityLabel={`${entry.name} · ${t`Group invite`}`}
        onPress={onOpen}
        className="flex-row items-center gap-[12px]"
      >
        <GroupListAvatar view={avatar} size={44} />
        <View className="min-w-0 flex-1 gap-[2px]">
          <View className="flex-row items-center gap-[6px]">
            <Text numberOfLines={1} className="shrink flex-1 text-title font-bold text-foreground">
              {entry.name}
            </Text>
            {timeLabel !== null && <Text className="text-label text-text-3">{timeLabel}</Text>}
          </View>
          <Text testID={`group-invite-meta-${entry.groupId}`} className="text-label text-text-3">
            {meta}
          </Text>
          {inviterName !== null && (
            <Text
              testID={`group-invite-by-${entry.groupId}`}
              numberOfLines={1}
              className="text-label text-muted-foreground"
            >
              {i18n._(msg({ message: `Invited by ${ph({ inviterName })}` }))}
            </Text>
          )}
        </View>
      </Pressable>
      <View className="mt-[10px] mb-[10px] flex-row gap-[8px] pl-[56px]">
        <Button
          testID={`group-invite-accept-${entry.groupId}`}
          size="small"
          disabled={pending || entry.invitationId == null}
          onPress={() => act(true)}
        >
          {t`Accept`}
        </Button>
        <Button
          testID={`group-invite-decline-${entry.groupId}`}
          size="small"
          variant="ghost"
          disabled={pending || entry.invitationId == null}
          onPress={() => act(false)}
        >
          {t`Decline`}
        </Button>
      </View>
    </View>
  );
}
