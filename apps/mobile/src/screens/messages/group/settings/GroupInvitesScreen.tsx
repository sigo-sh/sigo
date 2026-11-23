// 邀请（SIGLA-2334，稿 `mobile-group-settings-invites`；原 GroupInvitesSheet 并入这里，审批开关挪到 Profile）：
//  * admin+（私密群）：新建链接（过期 1 / 7 / 30 天或不过期 × 次数 1 / 10 / 50 / 不限）+ 链接列表（⋯ 复制 / 分享 / 撤销，失效置灰）；
//  * 公开群：群链接一行（复制）；
//  * 所有成员：邀请指定用户（选人时先预检：已是成员 / 已邀请 / 不接受群邀请）。
import { useRef, useState } from "react";
import { Share, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import * as Clipboard from "expo-clipboard";

import {
  useGroupInviteAdmin,
  type GroupInvitationPrecheckReason,
  type GroupInviteLinkView,
  type GroupInviteTtl,
  type GroupInviteUseLimit,
} from "@sigla/social";
import { dayLabel, GROUP_INVITE_TTLS, groupInviteLinkStatusOf } from "@sigla/social/shell";
import { useTraderSearch } from "@sigla/users";

import { notify } from "../../../../platform/feedback/feedback";
import { useThemeColors } from "../../../../platform/theme/useThemeColors";
import { publicUserSource } from "../../../../platform/users/publicUserSource";
import {
  ActionMenu,
  Button,
  Card,
  Header,
  Icon,
  SearchField,
  SettingsGroup,
  SettingsRow,
  Tag,
} from "../../../../ui";
import { UserAvatar } from "../../../users/UserAvatar";
import { groupInviteUrl, groupPageUrl } from "../groupSiteLink";
import {
  GroupSettingsFrame,
  SettingsNote,
  SettingsScroll,
  type GroupSettingsContext,
} from "./groupSettingsFrame";
import { usePeerHandle } from "./groupSettingsHooks";

type InviteAdmin = ReturnType<typeof useGroupInviteAdmin>;
type MaxUsesKey = "1" | "10" | "50" | "unlimited";
const MAX_USES: Readonly<Record<MaxUsesKey, GroupInviteUseLimit | null>> = {
  "1": 1,
  "10": 10,
  "50": 50,
  unlimited: null,
};

export function GroupInvitesScreen() {
  const { t } = useLingui();
  return (
    <GroupSettingsFrame testID="group-settings-invites-screen" title={t`Invites`}>
      {(context) => <InvitesBody context={context} />}
    </GroupSettingsFrame>
  );
}

function InvitesBody({ context }: { readonly context: GroupSettingsContext }) {
  const { t } = useLingui();
  const { group, ability } = context;
  const manageLinks = group.visibility === "private" && ability.canEdit;
  const invites = useGroupInviteAdmin(group.groupId, manageLinks);
  const groupLink = groupPageUrl(group.groupId);
  return (
    <>
      <Header title={t`Invites`} border={false} />
      <SettingsScroll>
        {manageLinks && <InviteLinks invites={invites} />}
        {group.visibility === "public" && (
          <SettingsGroup
            caption={t`Group link`}
            footer={t`Anyone with this link can read and join this public group.`}
          >
            <SettingsRow
              testID="group-invites-group-link"
              label={
                <Text className="font-mono text-body text-foreground" numberOfLines={1}>
                  {groupLink.replace(/^https?:\/\//, "")}
                </Text>
              }
              control={
                <Button
                  variant="secondary"
                  size="small"
                  onPress={() =>
                    void Clipboard.setStringAsync(groupLink).then(() => notify(t`Link copied.`))
                  }
                >
                  {t`Copy link`}
                </Button>
              }
            />
          </SettingsGroup>
        )}
        <InviteSomeone invites={invites} />
      </SettingsScroll>
    </>
  );
}

function InviteLinks({ invites }: { readonly invites: InviteAdmin }) {
  const { t } = useLingui();
  const [ttl, setTtl] = useState<GroupInviteTtl>("7d");
  const [maxUses, setMaxUses] = useState<MaxUsesKey>("10");
  // 防连点的进行中标记（不参与渲染，用 ref）。
  const creating = useRef(false);
  const [nowMs] = useState(() => Date.now());
  const ttlLabel = (value: GroupInviteTtl) =>
    value === "1d"
      ? t`1 day`
      : value === "7d"
        ? t`7 days`
        : value === "30d"
          ? t`30 days`
          : t`Never`;
  const usesLabel: Readonly<Record<MaxUsesKey, string>> = {
    "1": t`1 use`,
    "10": t`10 uses`,
    "50": t`50 uses`,
    unlimited: t`Unlimited`,
  };
  const create = async () => {
    if (creating.current) return;
    creating.current = true;
    const ok = await invites.createLink({ ttl, maxUses: MAX_USES[maxUses] });
    creating.current = false;
    if (!ok) notify(t`Couldn’t create an invite link.`, "error");
    else notify(t`Invite link created.`);
  };
  return (
    <>
      <SettingsGroup
        caption={t`New link`}
        footer={t`Only people with a link can join. Turn on approval in Profile to review them first.`}
      >
        <SettingsRow<GroupInviteTtl>
          testID="group-invite-ttl"
          label={t`Expires after`}
          menu={{
            title: t`Expires after`,
            options: GROUP_INVITE_TTLS.map((value) => ({ value, label: ttlLabel(value) })),
            value: ttl,
            onSelect: setTtl,
            testID: "group-invite-ttl-menu",
          }}
        />
        <SettingsRow<MaxUsesKey>
          testID="group-invite-max-uses"
          label={t`Max uses`}
          menu={{
            title: t`Max uses`,
            options: (Object.keys(MAX_USES) as MaxUsesKey[]).map((value) => ({
              value,
              label: usesLabel[value],
            })),
            value: maxUses,
            onSelect: setMaxUses,
            testID: "group-invite-max-uses-menu",
          }}
        />
        <SettingsRow
          testID="group-invite-link-create"
          label={<Text className="text-body font-semibold text-primary">{t`Create link`}</Text>}
          accessibilityRole="button"
          accessibilityLabel={t`Create link`}
          onPress={() => void create()}
        />
      </SettingsGroup>
      {invites.links.length > 0 && (
        <View className="gap-[7px]">
          <Text className="px-gutter text-label font-semibold uppercase tracking-wide text-text-3">
            {t`Invite links`}
          </Text>
          <Card pad="none" radius="grouped" className="overflow-hidden">
            {invites.links.map((link, index) => (
              <InviteLinkRow
                key={link.token}
                link={link}
                nowMs={nowMs}
                last={index === invites.links.length - 1}
                onRevoke={() =>
                  void invites.revokeLink(link.token).then((ok) => {
                    if (!ok) notify(t`Couldn’t revoke the link.`, "error");
                  })
                }
              />
            ))}
          </Card>
        </View>
      )}
    </>
  );
}

function InviteLinkRow({
  link,
  nowMs,
  last,
  onRevoke,
}: {
  readonly link: GroupInviteLinkView;
  readonly nowMs: number;
  readonly last: boolean;
  readonly onRevoke: () => void;
}) {
  const { t, i18n } = useLingui();
  const colors = useThemeColors();
  const creator = usePeerHandle(link.createdBy);
  const status = groupInviteLinkStatusOf(link, nowMs);
  const active = status === "active";
  const url = groupInviteUrl(link.token);
  const statusLabel =
    status === "active"
      ? t`Active`
      : status === "revoked"
        ? t`Revoked`
        : status === "used-up"
          ? t`Used up`
          : t`Expired`;
  const expiry =
    status === "revoked"
      ? i18n._(msg({ message: `Revoked ${ph({ day: dayLabel(i18n, link.revokedAt) ?? "" })}` }))
      : link.expiresAt === null
        ? t`Never expires`
        : status === "expired"
          ? i18n._(msg({ message: `Expired ${ph({ day: dayLabel(i18n, link.expiresAt) ?? "" })}` }))
          : i18n._(
              msg({ message: `Expires ${ph({ day: dayLabel(i18n, link.expiresAt) ?? "" })}` }),
            );
  const used =
    link.maxUses === null
      ? link.uses === 1
        ? t`1 use`
        : i18n._(msg({ message: `${ph({ uses: i18n.number(link.uses) })} uses` }))
      : i18n._(
          msg({
            message: `${ph({ uses: i18n.number(link.uses) })} / ${ph({ max: i18n.number(link.maxUses) })} uses`,
          }),
        );
  const meta = i18n._(
    msg({ message: `By ${ph({ creator: creator.handle })} · ${ph({ expiry })} · ${ph({ used })}` }),
  );
  return (
    <View
      className="pl-gutter"
      testID={`group-invite-link-${link.token}`}
      style={{ opacity: active ? 1 : 0.6 }}
    >
      <View
        className={`min-h-[60px] flex-row items-center gap-3 py-2.5 pr-gutter ${last ? "" : "border-b border-hair"}`}
      >
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="font-mono text-label text-foreground" numberOfLines={1}>
            {url.replace(/^https?:\/\//, "")}
          </Text>
          <Text className="text-label text-text-3" numberOfLines={1}>
            {meta}
          </Text>
        </View>
        <Tag tone={active ? "up" : "neutral"}>{statusLabel}</Tag>
        {active && (
          <ActionMenu<"copy" | "share" | "revoke">
            title={t`Link actions`}
            testID={`group-invite-link-menu-${link.token}`}
            accessibilityLabel={t`Link actions`}
            actions={[
              { key: "copy", label: t`Copy link`, systemImage: "doc.on.doc" },
              { key: "share", label: t`Share…`, systemImage: "square.and.arrow.up" },
              { key: "revoke", label: t`Revoke link`, systemImage: "trash", tone: "short" },
            ]}
            onAction={(key) => {
              if (key === "copy")
                void Clipboard.setStringAsync(url).then(() => notify(t`Invite link copied.`));
              else if (key === "share") void Share.share({ message: url });
              else onRevoke();
            }}
          >
            <View className="size-8 items-center justify-center rounded-full bg-fill-2">
              <Icon name="ellipsis-horizontal" size={16} color={colors.foreground} />
            </View>
          </ActionMenu>
        )}
      </View>
    </View>
  );
}

function InviteSomeone({ invites }: { readonly invites: InviteAdmin }) {
  const { t } = useLingui();
  const [query, setQuery] = useState("");
  const [states, setStates] = useState<Readonly<Record<string, string>>>({});
  const trimmed = query.trim();
  const search = useTraderSearch(publicUserSource(), trimmed, trimmed.length >= 2);
  const reasonText = (reason: GroupInvitationPrecheckReason | null): string =>
    reason === "ALREADY_MEMBER"
      ? t`Already a member`
      : reason === "INVITATION_PENDING"
        ? t`Invited`
        : reason === "INVITE_POLICY"
          ? t`Doesn’t accept group invites`
          : reason === "BANNED"
            ? t`Banned`
            : t`Can’t be invited`;
  const invite = async (userId: string) => {
    const precheck = await invites.precheckInvite(userId);
    if (precheck !== null && !precheck.allowed) {
      setStates((current) => ({ ...current, [userId]: reasonText(precheck.reason) }));
      return;
    }
    const result = await invites.invite(userId);
    if (result === null) {
      notify(t`Couldn’t send the invite. Try again.`, "error");
      return;
    }
    setStates((current) => ({ ...current, [userId]: t`Invited` }));
    notify(t`Invite sent.`);
  };
  const rows = trimmed.length >= 2 ? search.rows.filter((row) => row.user !== null) : [];
  return (
    <View className="gap-[7px]">
      <Text className="px-gutter text-label font-semibold uppercase tracking-wide text-text-3">
        {t`Invite someone`}
      </Text>
      <SearchField
        testID="group-invite-search"
        value={query}
        placeholder={t`Search people`}
        autoCapitalize="none"
        onChangeText={setQuery}
      />
      {rows.length > 0 && (
        <Card pad="none" radius="grouped" className="mt-[5px] overflow-hidden">
          {rows.map((row, index) => {
            const user = row.user!;
            const state = states[user.userId];
            return (
              <View key={user.userId} className="pl-gutter" testID={`group-invite-${user.userId}`}>
                <View
                  className={`min-h-[56px] flex-row items-center gap-3 py-2 pr-gutter ${
                    index === rows.length - 1 ? "" : "border-b border-hair"
                  }`}
                >
                  <UserAvatar avatar={user.avatar} size={36} />
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text className="text-body font-semibold text-foreground" numberOfLines={1}>
                      {user.displayName ?? `@${user.username}`}
                    </Text>
                    <Text className="text-label text-text-3" numberOfLines={1}>
                      {state === undefined ? `@${user.username}` : `@${user.username} · ${state}`}
                    </Text>
                  </View>
                  {state === undefined && (
                    <Button
                      testID={`group-invite-send-${user.userId}`}
                      variant="secondary"
                      size="small"
                      onPress={() => void invite(user.userId)}
                    >
                      {t`Invite`}
                    </Button>
                  )}
                </View>
              </View>
            );
          })}
        </Card>
      )}
      <SettingsNote>{t`They’ll find the invite in Requests and join only if they accept.`}</SettingsNote>
    </View>
  );
}
