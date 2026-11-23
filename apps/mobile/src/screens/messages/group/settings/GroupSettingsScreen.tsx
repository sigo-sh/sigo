// 群设置首页（SIGLA-2334，稿 `mobile-group-settings`）：群页 ⋯ → Group settings 的 push 屏。
// 分组按角色裁（内核 `groupSettingsSectionsOf`）：member 只见 About / Members / Invites / Leave；moderator 加 Join requests 与
// Safety；admin 加资料编辑、Channels、邀请链接；owner 加转让 / 解散。自动群 / 官方群：资料只读，没有 Channels / Access / Reports。
import { useState } from "react";
import { Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useGroupAdmin,
  useGroupHeads,
  useGroupInviteAdmin,
  useGroupReports,
  type GroupView,
} from "@sigla/social";
import {
  groupActiveTimeoutUntil,
  groupInviteLinkStatusOf,
  groupListAvatarOf,
  groupReportCardsOf,
  groupSettingsSectionsOf,
} from "@sigla/social/shell";

import { notify } from "../../../../platform/feedback/feedback";
import { Header, SettingsGroup, SettingsRow } from "../../../../ui";
import { GroupListAvatar } from "../../GroupListAvatar";
import { useGroupAlert } from "./groupSettingsAlert";
import {
  GroupSettingsFrame,
  SettingsScroll,
  type GroupSettingsContext,
} from "./groupSettingsFrame";
import { useGroupSettingsNav } from "./groupSettingsHooks";

export function GroupSettingsScreen() {
  const { t } = useLingui();
  return (
    <GroupSettingsFrame testID="group-settings-screen" title={t`Group settings`}>
      {(context) => <GroupSettingsHome context={context} />}
    </GroupSettingsFrame>
  );
}

function GroupSettingsHome({ context }: { readonly context: GroupSettingsContext }) {
  const { t, i18n } = useLingui();
  const { userId, group, ability } = context;
  const nav = useGroupSettingsNav(group.groupId);
  const alert = useGroupAlert();
  const sections = groupSettingsSectionsOf({
    role: group.myRole ?? "member",
    origin: group.origin,
    visibility: group.visibility,
  });
  const has = (key: (typeof sections)[number]["key"]) => sections.some((s) => s.key === key);
  const admin = useGroupAdmin(userId, group.groupId, ability.canModerate);
  const invites = useGroupInviteAdmin(
    group.groupId,
    ability.canModerate && group.visibility === "private",
  );
  const reports = useGroupReports(userId, group.groupId, has("reports"), "open");
  const openReports = groupReportCardsOf(reports.reports).length;
  const [nowMs] = useState(() => Date.now());
  const activeLinks = invites.links.filter(
    (link) => groupInviteLinkStatusOf(link, nowMs) === "active",
  ).length;
  const raidOn = groupActiveTimeoutUntil(admin.settings?.raidModeUntil, nowMs) !== null;
  const pending = invites.requests.length;
  const count = (n: number) => i18n.number(n);

  const leave = () => {
    if (ability.isOwner) {
      alert.confirm({
        title: t`Transfer ownership first`,
        body: i18n._(
          msg({
            message: `You own ${ph({ name: group.name })}. Make another member the owner before you leave, or dissolve the group.`,
          }),
        ),
        confirmLabel: t`Choose`,
        onConfirm: nav.members,
      });
      return;
    }
    alert.confirm({
      title: i18n._(msg({ message: `Leave ${ph({ name: group.name })}?` })),
      body:
        group.visibility === "private"
          ? t`You’ll need a new invite link to join again.`
          : t`You can join again anytime.`,
      confirmLabel: t`Leave`,
      destructive: true,
      onConfirm: () => {
        void context.leave().then((error) => {
          if (error === "OWNER_MUST_TRANSFER")
            notify(t`Owners can’t leave their own group.`, "error");
          else if (error !== null) notify(t`Couldn’t leave this group. Try again.`, "error");
          else nav.exitGroup();
        });
      },
    });
  };
  const dissolve = () => {
    alert.prompt({
      title: i18n._(msg({ message: `Dissolve ${ph({ name: group.name })}?` })),
      body: t`The group becomes read-only and leaves Discover and search. Members can read it for 30 days, then it’s deleted. This can’t be undone. Type the group name to confirm.`,
      confirmLabel: t`Dissolve`,
      onSubmit: (typed) => {
        if (typed !== null && typed.trim() !== group.name) {
          notify(t`The name doesn’t match. The group wasn’t dissolved.`, "error");
          return;
        }
        void admin.dissolve().then((error) => {
          if (error !== null) {
            notify(t`Couldn’t dissolve the group. Try again.`, "error");
            return;
          }
          notify(t`Group dissolved.`);
          nav.exitGroup();
        });
      },
    });
  };

  return (
    <>
      <Header title={t`Group settings`} border={false} />
      <SettingsScroll>
        <GroupHero userId={userId} group={group} />
        <SettingsGroup
          {...(ability.managed
            ? {
                footer: t`Sigla runs this group and sets its channels and rules. Moderators are community members appointed by Sigla.`,
              }
            : {})}
        >
          <SettingsRow
            testID="group-settings-profile"
            label={ability.canEdit ? t`Profile` : t`About`}
            {...(ability.canEdit ? { sub: t`Name, icon, description, who can join` } : {})}
            chevron
            onPress={nav.profile}
          />
          {has("channels") && (
            <SettingsRow
              testID="group-settings-channels"
              label={t`Channels`}
              value={count(group.channels.length)}
              chevron
              onPress={nav.channels}
            />
          )}
          <SettingsRow
            testID="group-settings-members"
            label={t`Members`}
            value={count(group.memberCount)}
            chevron
            onPress={nav.members}
          />
        </SettingsGroup>
        {has("invites") && (
          <SettingsGroup caption={t`Access`}>
            <SettingsRow
              testID="group-settings-invites"
              label={t`Invites`}
              {...(ability.canEdit && group.visibility === "private"
                ? {
                    value:
                      activeLinks === 1
                        ? t`1 active link`
                        : i18n._(msg({ message: `${ph({ n: count(activeLinks) })} active links` })),
                  }
                : { sub: t`Invite people you know` })}
              chevron
              onPress={nav.invites}
            />
            {has("requests") && (
              <SettingsRow
                testID="group-settings-requests"
                label={t`Join requests`}
                value={count(pending)}
                trailingDot={pending > 0}
                chevron
                onPress={nav.requests}
              />
            )}
          </SettingsGroup>
        )}
        {has("moderation") && (
          <SettingsGroup caption={t`Safety`}>
            <SettingsRow
              testID="group-settings-moderation"
              label={t`Moderation`}
              sub={raidOn ? t`Raid protection is on` : t`Raid protection, slow mode, links, words`}
              {...(raidOn ? { value: t`On` } : {})}
              trailingDot={raidOn}
              chevron
              onPress={nav.moderation}
            />
            {has("reports") && (
              <SettingsRow
                testID="group-settings-reports"
                label={t`Reports`}
                value={count(openReports)}
                trailingDot={openReports > 0}
                chevron
                onPress={nav.reports}
              />
            )}
          </SettingsGroup>
        )}
        <SettingsGroup
          {...(ability.isOwner
            ? {
                footer: t`Owners can’t leave until they transfer ownership. Dissolving makes the group read-only for 30 days, then deletes it.`,
              }
            : {})}
        >
          {ability.isOwner && (
            <SettingsRow
              testID="group-settings-transfer"
              label={t`Transfer ownership`}
              chevron
              onPress={nav.members}
            />
          )}
          <SettingsRow
            testID="group-settings-leave"
            label={t`Leave group`}
            destructive
            onPress={leave}
          />
          {ability.isOwner && (
            <SettingsRow
              testID="group-settings-dissolve"
              label={t`Dissolve group`}
              destructive
              onPress={dissolve}
            />
          )}
        </SettingsGroup>
      </SettingsScroll>
    </>
  );
}

/** 顶部群头（稿：72 头像 + 群名 22/800 + 类别行 + 简介）。资料页只读态也用（88 档）。 */
export function GroupHero({
  userId,
  group,
  size = 72,
  kind = true,
}: {
  readonly userId: string;
  readonly group: GroupView;
  readonly size?: 72 | 88;
  /** 类别行（`Private group · 24 members`）；资料只读态不要。 */
  readonly kind?: boolean;
}) {
  const { t, i18n } = useLingui();
  const heads = useGroupHeads({ userId }, ACTIVE_MARKET_DATA_DEMAND, true);
  const head = heads.heads.get(group.groupId);
  const avatar = groupListAvatarOf(
    {
      groupKey: head?.groupKey ?? null,
      official: group.official,
      iconUrl: group.iconUrl ?? head?.iconUrl ?? null,
    },
    group.name,
  );
  const members = i18n.number(group.memberCount);
  const kindLabel = group.official
    ? i18n._(msg({ message: `Official · ${ph({ members })} members` }))
    : group.visibility === "private"
      ? i18n._(msg({ message: `Private group · ${ph({ members })} members` }))
      : i18n._(msg({ message: `Public group · ${ph({ members })} members` }));
  return (
    <View className="items-center gap-1 px-gutter pt-1" testID="group-settings-hero">
      <GroupListAvatar view={avatar} size={size} />
      <Text className="mt-2.5 text-center text-headline font-extrabold text-foreground">
        {group.name}
      </Text>
      {kind && <Text className="text-body text-muted-foreground">{kindLabel}</Text>}
      {group.description ? (
        <Text className="mt-1.5 text-center text-body text-text-3">{group.description}</Text>
      ) : kind ? null : (
        <Text className="mt-1 text-center text-body text-text-3">{t`No description yet.`}</Text>
      )}
    </View>
  );
}
