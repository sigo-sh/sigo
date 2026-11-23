// 单个成员（SIGLA-2334，稿 `mobile-group-settings-member`）：moderator+ 对低一级的人，从 Members 点一行进来。
// Role 菜单：admin 任免 moderator，owner 再任免 admin（可做的任免由内核 `groupMemberActionsOf` 给）；Transfer ownership = 转让
// （系统确认）；Moderation：禁言（moderator ≤ 7 天、admin+ ≤ 28 天）/ 解除禁言（正在禁言时）/ 移出 / 封禁（admin+）→ 处置 sheet。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import {
  useDurationLabel,
  useGroupAdmin,
  useGroupMemberList,
  useRoleLabel,
  type GroupMemberRoleAction,
  type GroupMemberView,
  type GroupRole,
} from "@sigla/social";
import {
  dayLabel,
  formatGroupRetryCountdown,
  groupMemberActionsOf,
  groupMuteDurationsOf,
  groupSecondsUntil,
} from "@sigla/social/shell";

import { notify } from "../../../../../platform/feedback/feedback";
import { Header, SettingsGroup, SettingsRow, useSheetWith } from "../../../../../ui";
import { UserAvatar } from "../../../../users/UserAvatar";
import { useGroupAlert } from "../groupSettingsAlert";
import {
  GroupSettingsFrame,
  SettingsNote,
  SettingsScroll,
  type GroupSettingsContext,
} from "../groupSettingsFrame";
import { useGroupSettingsNav, usePeerHandle, useRouteParam } from "../groupSettingsHooks";
import { MemberSanctionSheet, type MemberSanctionSubject } from "../MemberSanctionSheet";

export function GroupMemberScreen() {
  const { t } = useLingui();
  const memberId = useRouteParam("userId") ?? "";
  const username = useRouteParam("username");
  return (
    <GroupSettingsFrame testID="group-settings-member-screen" title={t`Member`}>
      {(context) => <MemberLoader context={context} memberId={memberId} username={username} />}
    </GroupSettingsFrame>
  );
}

function MemberLoader({
  context,
  memberId,
  username,
}: {
  readonly context: GroupSettingsContext;
  readonly memberId: string;
  readonly username: string | null;
}) {
  const { t } = useLingui();
  // 列表分页不一定载到他：带用户名就按前缀搜，直接命中这一行（同成员页查询，任免 / 处置后一起失效重拉）。
  const list = useGroupMemberList(context.group.groupId, username ?? "", true);
  const member = list.members.find((candidate) => candidate.userId === memberId) ?? null;
  if (member === null)
    return (
      <>
        <Header title={username === null ? t`Member` : `@${username}`} border={false} />
        <SettingsScroll>
          <SettingsNote>
            {list.isLoading ? t`Loading…` : t`This person is no longer a member of this group.`}
          </SettingsNote>
        </SettingsScroll>
      </>
    );
  return <MemberBody context={context} member={member} />;
}

/** 任免动作 → 目标角色（转让单列，不进 Role 菜单）。 */
function roleTargetOf(action: GroupMemberRoleAction): GroupRole | null {
  if (action === "make-moderator") return "moderator";
  if (action === "make-admin") return "admin";
  if (action === "remove-moderator" || action === "remove-admin") return "member";
  return null;
}

function MemberBody({
  context,
  member,
}: {
  readonly context: GroupSettingsContext;
  readonly member: GroupMemberView;
}) {
  const { t, i18n } = useLingui();
  const { userId, group, ability } = context;
  const admin = useGroupAdmin(userId, group.groupId, true);
  const nav = useGroupSettingsNav(group.groupId);
  const alert = useGroupAlert();
  const roleLabel = useRoleLabel();
  const durationLabel = useDurationLabel();
  const peer = usePeerHandle(member.userId);
  const sanctionSheet = useSheetWith<MemberSanctionSubject>();
  const [nowMs] = useState(() => Date.now());
  const handle = peer.handle || `@${member.username ?? ""}`;
  const mutedSeconds = groupSecondsUntil(member.timedOutUntil, nowMs);
  const actions = groupMemberActionsOf({
    actorRole: ability.role,
    origin: group.origin,
    targetRole: member.role,
    isSelf: member.userId === userId,
    targetMuted: mutedSeconds !== null,
  });
  const joined = dayLabel(i18n, member.joinedAt);
  const sub =
    mutedSeconds !== null
      ? i18n._(
          msg({
            message: `${ph({ role: roleLabel(member.role) })} · Muted · ${ph({ left: formatGroupRetryCountdown(mutedSeconds) })} left`,
          }),
        )
      : joined === null
        ? roleLabel(member.role)
        : i18n._(
            msg({ message: `${ph({ role: roleLabel(member.role) })} · Joined ${ph({ joined })}` }),
          );
  const roleTargets = (actions?.roles ?? [])
    .map(roleTargetOf)
    .filter((role): role is GroupRole => role !== null);
  const roleOptions = [member.role, ...roleTargets].map((role) => ({
    value: role,
    label: roleLabel(role),
  }));
  const canTransfer = actions?.roles.includes("transfer") === true;
  const moderation = actions?.moderation ?? [];

  const setRole = (role: GroupRole) => {
    if (role === member.role || role === "owner") return;
    void admin.setRole(member.userId, role).then((error) => {
      if (error === null) notify(t`Member role updated.`);
      else notify(t`Couldn’t change the role. Try again.`, "error");
    });
  };
  const transfer = () => {
    alert.confirm({
      title: i18n._(msg({ message: `Transfer ownership to ${ph({ handle })}?` })),
      body: i18n._(
        msg({
          message: `${ph({ name: peer.name || handle })} becomes the owner of ${ph({ group: group.name })}. You become an admin. Only the new owner can transfer it back.`,
        }),
      ),
      confirmLabel: t`Transfer`,
      destructive: true,
      onConfirm: () => {
        void admin.transferOwner(member.userId).then((error) => {
          if (error !== null) {
            notify(t`Couldn’t transfer ownership. Try again.`, "error");
            return;
          }
          notify(t`Ownership transferred.`);
          nav.home();
        });
      },
    });
  };
  const unmute = () => {
    void admin.moderateMember(member.userId, "untimeout", { reason: "other" }).then((error) => {
      if (error === null) notify(i18n._(msg({ message: `${ph({ handle })} can post again.` })));
      else notify(t`Couldn’t unmute. Try again.`, "error");
    });
  };
  const sanction = (action: MemberSanctionSubject["action"]) =>
    void sanctionSheet.present({ action, userId: member.userId, handle, reason: "spam" });

  return (
    <>
      <Header title={handle} border={false} />
      <SettingsScroll>
        <View className="items-center gap-1">
          <UserAvatar avatar={peer.user?.avatar ?? { kind: "preset", id: "default" }} size={72} />
          <Text className="mt-2.5 text-headline font-extrabold text-foreground">
            {peer.name || handle}
          </Text>
          <Text
            className={`text-body ${mutedSeconds === null ? "text-muted-foreground" : "text-warning"}`}
          >
            {sub}
          </Text>
        </View>
        <SettingsGroup>
          <SettingsRow
            testID="group-member-view-profile"
            label={t`View profile`}
            chevron
            onPress={() => nav.profileOf(member.userId)}
          />
        </SettingsGroup>
        {(roleOptions.length > 1 || canTransfer) && (
          <SettingsGroup
            caption={t`Role`}
            footer={
              ability.isOwner
                ? t`Admins manage channels, members and invite links. Moderators remove messages, mute people and review join requests.`
                : t`Moderators remove messages, mute people and review join requests.`
            }
          >
            {roleOptions.length > 1 && (
              <SettingsRow<GroupRole>
                testID="group-member-role"
                label={t`Role`}
                menu={{
                  title: t`Role`,
                  options: roleOptions,
                  value: member.role,
                  onSelect: setRole,
                  testID: "group-member-role-menu",
                }}
              />
            )}
            {canTransfer && (
              <SettingsRow
                testID="group-member-transfer"
                label={t`Transfer ownership`}
                sub={i18n._(
                  msg({
                    message: `Make ${ph({ name: peer.name || handle })} the owner. You become an admin.`,
                  }),
                )}
                chevron
                onPress={transfer}
              />
            )}
          </SettingsGroup>
        )}
        {moderation.length > 0 && (
          <SettingsGroup caption={t`Moderation`} footer={t`They’ll see the reason and can appeal.`}>
            {moderation.map((action) =>
              action === "mute" ? (
                <SettingsRow
                  key={action}
                  testID="group-member-mute"
                  label={t`Mute`}
                  sub={i18n._(
                    msg({
                      message: `Up to ${ph({ cap: durationLabel(groupMuteDurationsOf(ability.role).at(-1) ?? 0) })}`,
                    }),
                  )}
                  chevron
                  onPress={() => sanction("mute")}
                />
              ) : action === "unmute" ? (
                <SettingsRow
                  key={action}
                  testID="group-member-unmute"
                  label={t`Unmute`}
                  sub={t`They can post again right away.`}
                  onPress={unmute}
                />
              ) : (
                <SettingsRow
                  key={action}
                  testID={`group-member-${action}`}
                  label={action === "kick" ? t`Remove from group` : t`Ban`}
                  destructive
                  onPress={() => sanction(action)}
                />
              ),
            )}
          </SettingsGroup>
        )}
      </SettingsScroll>
      <MemberSanctionSheet
        sheet={sanctionSheet}
        actorRole={ability.role}
        privateGroup={group.visibility === "private"}
        onSubmit={(subject, options) =>
          admin.moderateMember(
            subject.userId,
            subject.action === "mute" ? "timeout" : subject.action,
            options,
          )
        }
      />
    </>
  );
}
