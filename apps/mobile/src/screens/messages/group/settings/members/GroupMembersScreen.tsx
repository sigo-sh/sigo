// 成员与角色（SIGLA-2334，稿 `mobile-group-settings-members`）：搜索（服务端用户名前缀，防抖）+ Staff / Members 分组
// （服务端分页，Show more 续页）；角色徽章中性色、禁言剩余 warning；能处置的人（内核 `groupMemberActionsOf`）才有箭头进成员页；
// admin+ 多一个 Banned 分组可解封。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  useDebounced,
  useGroupAdmin,
  useGroupBans,
  useGroupMemberList,
  useReasonLabel,
  useRoleLabel,
  type GroupBanView,
  type GroupMemberView,
} from "@sigla/social";
import {
  dayLabel,
  formatGroupRetryCountdown,
  groupMemberActionsOf,
  groupMemberGroupsOf,
  groupSecondsUntil,
} from "@sigla/social/shell";

import { notify } from "../../../../../platform/feedback/feedback";
import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Button, Card, Header, Icon, SearchField, Tag } from "../../../../../ui";
import { UserAvatar } from "../../../../users/UserAvatar";
import {
  GroupSettingsFrame,
  SettingsNote,
  SettingsScroll,
  type GroupSettingsContext,
} from "../groupSettingsFrame";
import { useGroupSettingsNav, usePeerHandle } from "../groupSettingsHooks";

const SEARCH_DEBOUNCE_MS = 240;

export function GroupMembersScreen() {
  const { t } = useLingui();
  return (
    <GroupSettingsFrame testID="group-settings-members-screen" title={t`Members`}>
      {(context) => <MembersBody context={context} />}
    </GroupSettingsFrame>
  );
}

function MembersBody({ context }: { readonly context: GroupSettingsContext }) {
  const { t, i18n } = useLingui();
  const { userId, group, ability } = context;
  const [query, setQuery] = useState("");
  const searchQuery = useDebounced(query.trim(), SEARCH_DEBOUNCE_MS);
  const list = useGroupMemberList(group.groupId, searchQuery, true);
  const admin = useGroupAdmin(userId, group.groupId, ability.canRemove);
  const bans = useGroupBans(group.groupId, ability.canRemove);
  const [nowMs] = useState(() => Date.now());
  const searching = searchQuery !== "";
  const { staff, members, staffCount, memberCount } = groupMemberGroupsOf(
    list.members,
    list.staffCount,
    group.memberCount,
  );
  const row = (member: GroupMemberView, index: number, total: number) => (
    <MemberRow
      key={member.userId}
      member={member}
      context={context}
      nowMs={nowMs}
      last={index === total - 1}
    />
  );
  return (
    <>
      <Header title={t`Members`} border={false} />
      <SettingsScroll>
        <SearchField
          testID="group-settings-members-search"
          value={query}
          placeholder={t`Search members`}
          autoCapitalize="none"
          onChangeText={setQuery}
        />
        {searching ? (
          <MemberGroup title={t`Results`} empty={list.members.length === 0 && !list.isLoading}>
            {list.members.map((member, index) => row(member, index, list.members.length))}
          </MemberGroup>
        ) : (
          <>
            <MemberGroup
              title={i18n._(
                msg({ message: `Staff · ${ph({ staffCount: i18n.number(staffCount) })}` }),
              )}
            >
              {staff.map((member, index) => row(member, index, staff.length))}
            </MemberGroup>
            <MemberGroup
              title={i18n._(
                msg({ message: `Members · ${ph({ memberCount: i18n.number(memberCount) })}` }),
              )}
              {...(ability.canModerate
                ? {
                    foot: t`You can act on people below your role. Tap someone to change their role, mute, remove or ban them.`,
                  }
                : {})}
            >
              {members.map((member, index) => row(member, index, members.length))}
            </MemberGroup>
          </>
        )}
        {list.hasMore && (
          <Button
            testID="group-settings-members-more"
            variant="ghost"
            size="small"
            onPress={list.loadMore}
          >
            {t`Show more`}
          </Button>
        )}
        {!searching && ability.canRemove && bans.length > 0 && (
          <MemberGroup
            title={i18n._(msg({ message: `Banned · ${ph({ count: i18n.number(bans.length) })}` }))}
            foot={t`Banned people can’t rejoin or open this group.`}
          >
            {bans.map((ban, index) => (
              <BannedRow
                key={ban.userId}
                ban={ban}
                last={index === bans.length - 1}
                onUnban={(handle) =>
                  admin.moderateMember(ban.userId, "unban", { reason: "other" }).then((error) => {
                    if (error === null)
                      notify(i18n._(msg({ message: `${ph({ handle })} was unbanned.` })));
                    else notify(t`Couldn’t unban. Try again.`, "error");
                  })
                }
              />
            ))}
          </MemberGroup>
        )}
      </SettingsScroll>
    </>
  );
}

function MemberGroup({
  title,
  foot,
  empty = false,
  children,
}: {
  readonly title: string;
  readonly foot?: string;
  readonly empty?: boolean;
  readonly children: React.ReactNode;
}) {
  const { t } = useLingui();
  return (
    <View className="gap-[7px]">
      <Text className="px-gutter text-label font-semibold uppercase tracking-wide text-text-3">
        {title}
      </Text>
      {empty ? (
        <SettingsNote>{t`No one found.`}</SettingsNote>
      ) : (
        <Card pad="none" radius="grouped" className="overflow-hidden">
          {children}
        </Card>
      )}
      {foot !== undefined && <SettingsNote>{foot}</SettingsNote>}
    </View>
  );
}

function MemberRow({
  member,
  context,
  nowMs,
  last,
}: {
  readonly member: GroupMemberView;
  readonly context: GroupSettingsContext;
  readonly nowMs: number;
  readonly last: boolean;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const { userId, group, ability } = context;
  const nav = useGroupSettingsNav(group.groupId);
  const peer = usePeerHandle(member.userId);
  const roleLabel = useRoleLabel();
  const username = peer.username ?? member.username ?? null;
  const handle = username === null ? peer.name : `@${username}`;
  const isSelf = member.userId === userId;
  const mutedSeconds = groupSecondsUntil(member.timedOutUntil, nowMs);
  const joined = dayLabel(i18n, member.joinedAt);
  const actions = groupMemberActionsOf({
    actorRole: ability.role,
    origin: group.origin,
    targetRole: member.role,
    isSelf,
    targetMuted: mutedSeconds !== null,
  });
  const sub =
    mutedSeconds !== null
      ? i18n._(
          msg({
            message: `Muted · ${ph({ left: formatGroupRetryCountdown(mutedSeconds) })} left`,
          }),
        )
      : joined === null
        ? handle
        : i18n._(msg({ message: `${ph({ handle })} · Joined ${ph({ joined })}` }));
  const body = (
    <View
      className={`min-h-[60px] flex-row items-center gap-3 py-2 pr-gutter ${last ? "" : "border-b border-hair"}`}
    >
      <UserAvatar avatar={peer.user?.avatar ?? { kind: "preset", id: "default" }} size={40} />
      <View className="min-w-0 flex-1 gap-0.5">
        <View className="min-w-0 flex-row items-center gap-1.5">
          <Text className="shrink text-body font-semibold text-foreground" numberOfLines={1}>
            {peer.name || handle}
          </Text>
          {member.role !== "member" && <Tag>{roleLabel(member.role)}</Tag>}
          {isSelf && <Text className="text-label text-text-3">{t`You`}</Text>}
        </View>
        <Text
          className={`text-label ${mutedSeconds === null ? "text-text-3" : "text-warning"}`}
          numberOfLines={1}
        >
          {sub}
        </Text>
      </View>
      {actions !== null && <Icon name="chevron-forward" size={17} color={colors.text3} />}
    </View>
  );
  if (actions === null)
    return (
      <View className="pl-gutter" testID={`group-settings-member-${member.userId}`}>
        {body}
      </View>
    );
  return (
    <Pressable
      className="pl-gutter"
      testID={`group-settings-member-${member.userId}`}
      accessibilityRole="button"
      accessibilityLabel={handle}
      onPress={() => nav.member(member.userId, username)}
    >
      {body}
    </Pressable>
  );
}

function BannedRow({
  ban,
  last,
  onUnban,
}: {
  readonly ban: GroupBanView;
  readonly last: boolean;
  readonly onUnban: (handle: string) => Promise<void>;
}) {
  const { t, i18n } = useLingui();
  const peer = usePeerHandle(ban.userId);
  const reasonLabel = useReasonLabel();
  const [pending, setPending] = useState(false);
  const day = dayLabel(i18n, ban.bannedAt);
  const sub = [
    day === null ? null : i18n._(msg({ message: `Banned ${ph({ day })}` })),
    ban.reason ? reasonLabel(ban.reason) : null,
  ]
    .filter((part) => part !== null && part !== "")
    .join(" · ");
  return (
    <View className="pl-gutter" testID={`group-settings-banned-${ban.userId}`}>
      <View
        className={`min-h-[60px] flex-row items-center gap-3 py-2 pr-gutter ${last ? "" : "border-b border-hair"}`}
      >
        <UserAvatar avatar={peer.user?.avatar ?? { kind: "preset", id: "default" }} size={40} />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="text-body font-semibold text-foreground" numberOfLines={1}>
            {peer.name || peer.handle}
          </Text>
          <Text className="text-label text-text-3" numberOfLines={1}>
            {sub}
          </Text>
        </View>
        <Button
          testID={`group-settings-unban-${ban.userId}`}
          variant="secondary"
          size="small"
          loading={pending}
          onPress={() => {
            setPending(true);
            void onUnban(peer.handle).finally(() => setPending(false));
          }}
        >
          {t`Unban`}
        </Button>
      </View>
    </View>
  );
}
