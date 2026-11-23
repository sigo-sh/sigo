// 群管理面板（SIGLA-2333 照 `web-group-settings` 稿；ADR-0278 §5 §6 §7 §9、ADR-0282）：群页上的大弹窗 + 左侧分区导航
// （Group：Profile / Channels / Members · Access：Invites / Join requests · Safety：Moderation / Reports）。
// 分区按角色裁（内核 `groupSettingsSectionsOf`）；全体成员可进。权限仍由服务端现场判，这里只决定露出哪些入口。
// 分区可深链（群页防突袭横幅 Review → Moderation）。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { LogOut, X } from "lucide-react";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useGroupAdmin,
  useGroupAppealReview,
  useGroupHeads,
  useGroupInviteAdmin,
  useGroupReports,
  type GroupSettingsNavGroup,
  type GroupSettingsSectionKey,
  type GroupView,
} from "@sigla/social";
import {
  groupListAvatarOf,
  groupReportCardsOf,
  groupSettingsAbilitiesOf,
  groupSettingsSectionOf,
  groupSettingsSectionsOf,
} from "@sigla/social/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";

import { SidebarGroupAvatar } from "@/layout/sidebar/SidebarGroupAvatar";

import { InvitesSection } from "./AccessSections";
import { ChannelsSection, type ChannelFormTarget } from "./ChannelsSection";
import { GroupSettingsConfirm } from "./GroupSettingsConfirm";
import { MembersSection } from "./MembersSection";
import { ModerationSection } from "./ModerationSection";
import { ProfileSection } from "./ProfileSection";
import { ReportsSection, type ReportsTab } from "./ReportsSection";
import { RequestsSection } from "./RequestsSection";

export function GroupSettingsDialog({
  section,
  onSection,
  onClose,
  userId,
  group,
  onLeave,
}: {
  /** 当前分区；null = 面板关着。 */
  readonly section: GroupSettingsSectionKey | null;
  readonly onSection: (section: GroupSettingsSectionKey) => void;
  readonly onClose: () => void;
  readonly userId: string;
  readonly group: GroupView;
  readonly onLeave: () => void;
}) {
  const { t, i18n } = useLingui();
  const open = section !== null;
  const ability = groupSettingsAbilitiesOf({
    role: group.myRole ?? "member",
    origin: group.origin,
  });
  const sections = groupSettingsSectionsOf({
    role: group.myRole ?? "member",
    origin: group.origin,
    visibility: group.visibility,
  });
  const current = groupSettingsSectionOf(sections, section);
  const showsReports = sections.some((item) => item.key === "reports");
  const admin = useGroupAdmin(userId, group.groupId, open);
  const invites = useGroupInviteAdmin(
    group.groupId,
    open && ability.canModerate && group.visibility === "private",
  );
  const openReports = useGroupReports(userId, group.groupId, open && showsReports, "open");
  const appeals = useGroupAppealReview(userId, group.groupId, open && ability.canReviewAppeals);
  const heads = useGroupHeads({ userId }, ACTIVE_MARKET_DATA_DEMAND, open);
  const head = heads.heads.get(group.groupId);
  const avatar = groupListAvatarOf(
    {
      groupKey: head?.groupKey ?? null,
      official: group.official,
      iconUrl: group.iconUrl ?? head?.iconUrl ?? null,
    },
    group.name,
  );
  const [channelForm, setChannelForm] = useState<ChannelFormTarget>(null);
  const [reportsTab, setReportsTab] = useState<ReportsTab>("open");
  const [transferHint, setTransferHint] = useState(false);
  const [leaving, setLeaving] = useState<"leave" | "leave-owner" | null>(null);

  const pendingRequests = invites.requests.length;
  const reportCards = groupReportCardsOf(openReports.reports);
  const openCards = reportCards.length;
  const ownerId = admin.members.find((member) => member.role === "owner")?.userId ?? null;
  const go = (key: GroupSettingsSectionKey) => {
    setChannelForm(null);
    setTransferHint(false);
    onSection(key);
  };

  const NAV_TITLES: Record<GroupSettingsNavGroup, string> = {
    group: t`Group`,
    access: t`Access`,
    safety: t`Safety`,
  };
  const TITLES: Record<GroupSettingsSectionKey, string> = {
    profile: t`Profile`,
    channels: t`Channels`,
    members: t`Members`,
    invites: t`Invites`,
    requests: t`Join requests`,
    moderation: t`Moderation`,
    reports: t`Reports`,
  };
  const subtitle: Record<GroupSettingsSectionKey, string> = {
    profile: ability.canEdit ? t`Name, icon, description and who can join.` : "",
    channels: t`Who sees each channel and who can post in it.`,
    members:
      group.memberCount === 1
        ? t`1 member`
        : i18n._(
            msg({ message: `${ph({ memberCount: i18n.number(group.memberCount) })} members` }),
          ),
    invites: ability.canEdit ? t`Invite links and direct invites.` : t`Invite people you know.`,
    requests:
      group.approvalRequired === true
        ? i18n._(
            msg({ message: `${ph({ pendingRequests: i18n.number(pendingRequests) })} pending` }),
          )
        : "",
    moderation: t`Raid protection, slow mode, allowed links and blocked words.`,
    reports:
      reportsTab === "appeals"
        ? i18n._(
            msg({
              message: `${ph({ length: i18n.number(appeals.appeals.length) })} waiting for you`,
            }),
          )
        : reportsTab === "handled"
          ? t`Last 30 days`
          : i18n._(msg({ message: `${ph({ openCards: i18n.number(openCards) })} open` })),
  };
  const counts: Partial<Record<GroupSettingsSectionKey, number>> = {
    requests: pendingRequests,
    reports: openCards,
  };
  const kind = ability.managed
    ? i18n._(
        msg({
          message: `Official · ${ph({ memberCount: i18n.number(group.memberCount) })} members`,
        }),
      )
    : group.visibility === "private"
      ? i18n._(
          msg({
            message: `Private group · ${ph({ memberCount: i18n.number(group.memberCount) })} members`,
          }),
        )
      : i18n._(
          msg({
            message: `Public group · ${ph({ memberCount: i18n.number(group.memberCount) })} members`,
          }),
        );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        size="xl"
        draggable={false}
        showCloseButton={false}
        data-testid="group-settings-dialog"
        // eslint-disable-next-line no-restricted-syntax -- 特例：群设置大弹窗照稿 920px（左栏分区 + 成员表），超出 ADR-0166 最宽 xl 档；新增档位需同步 canvas DS bundle，交大佬定
        className="h-[680px] max-h-[calc(100dvh-80px)] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0 sm:max-w-230 sm:grid-cols-[232px_minmax(0,1fr)] sm:grid-rows-1"
      >
        <nav
          aria-label={t`Group settings sections`}
          className="bg-fill-3 border-hair flex flex-col gap-4 border-b px-3 pt-5 pb-3 max-sm:overflow-x-auto sm:border-r sm:border-b-0"
        >
          <div className="flex items-center gap-2.5 px-1.5">
            <SidebarGroupAvatar view={avatar} size={36} />
            <span className="flex min-w-0 flex-col gap-px">
              <span className="text-body truncate font-semibold">{group.name}</span>
              <span className="text-caption text-muted-foreground">{kind}</span>
            </span>
          </div>
          {(["group", "access", "safety"] as const).map((navGroup) => {
            const items = sections.filter((item) => item.group === navGroup);
            if (items.length === 0) return null;
            return (
              <div key={navGroup} className="flex flex-col gap-0.5">
                <span className="text-caption text-muted-foreground px-2.5 pb-1">
                  {NAV_TITLES[navGroup]}
                </span>
                {items.map((item) => {
                  const active = item.key === current;
                  const count = counts[item.key] ?? 0;
                  return (
                    <Button
                      key={item.key}
                      type="button"
                      variant="ghost"
                      aria-current={active ? "page" : undefined}
                      data-testid={`group-settings-nav-${item.key}`}
                      className={cn(
                        "text-body h-auto w-full justify-between px-2.5 py-1.75",
                        active
                          ? "bg-fill-2 text-foreground font-medium"
                          : "text-muted-foreground font-normal",
                      )}
                      onClick={() => go(item.key)}
                    >
                      <span>{TITLES[item.key]}</span>
                      {count > 0 && (
                        <span className="text-caption bg-info text-on-fill flex h-4.5 min-w-4.5 items-center justify-center rounded-full px-1.25 font-semibold">
                          {i18n.number(count)}
                        </span>
                      )}
                    </Button>
                  );
                })}
              </div>
            );
          })}
          <div className="flex-1" />
          {group.myRole !== null && (
            <Button
              type="button"
              variant="ghost"
              data-testid="group-settings-leave"
              leftIcon={<LogOut className="size-4" />}
              className="text-body text-destructive hover:text-destructive h-auto w-full justify-start px-2.5 py-1.75 font-normal"
              onClick={() => setLeaving(ability.isOwner ? "leave-owner" : "leave")}
            >
              {t`Leave group`}
            </Button>
          )}
        </nav>

        <div className="flex min-h-0 min-w-0 flex-col">
          <div className="flex shrink-0 items-center gap-3 pt-4 pr-4 pb-3 pl-7">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <DialogTitle className="text-title font-semibold">{TITLES[current]}</DialogTitle>
              {subtitle[current] === "" ? (
                <DialogDescription className="sr-only">{TITLES[current]}</DialogDescription>
              ) : (
                <DialogDescription className="text-label text-muted-foreground">
                  {subtitle[current]}
                </DialogDescription>
              )}
            </div>
            {current === "channels" && channelForm === null && !group.archived && (
              <Button
                type="button"
                size="small"
                variant="outline"
                data-testid="group-settings-channel-new"
                onClick={() => setChannelForm("new")}
              >
                {t`New channel`}
              </Button>
            )}
            <DialogClose asChild>
              <Button
                type="button"
                size="small"
                iconOnly
                variant="ghost"
                aria-label={t({ message: "Close", context: "dialog-action" })}
                className="text-muted-foreground"
              >
                <X />
              </Button>
            </DialogClose>
          </div>
          <div
            data-thin-scroll
            className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-7 pt-2 pb-7"
          >
            {current === "profile" && (
              <ProfileSection
                group={group}
                ability={ability}
                avatar={avatar}
                admin={admin}
                ownerId={ownerId}
                pendingRequests={pendingRequests}
                onTransfer={() => {
                  go("members");
                  setTransferHint(true);
                }}
                onDissolved={onClose}
              />
            )}
            {current === "channels" && (
              <ChannelsSection
                group={group}
                admin={admin}
                form={channelForm}
                onForm={setChannelForm}
              />
            )}
            {current === "members" && (
              <MembersSection
                selfId={userId}
                group={group}
                ability={ability}
                admin={admin}
                transferHint={transferHint}
              />
            )}
            {current === "invites" && (
              <InvitesSection group={group} ability={ability} invites={invites} />
            )}
            {current === "requests" && (
              <RequestsSection
                group={group}
                ability={ability}
                invites={invites}
                onOpenProfile={() => go("profile")}
              />
            )}
            {current === "moderation" && (
              <ModerationSection group={group} ability={ability} admin={admin} />
            )}
            {current === "reports" && (
              <ReportsSection
                selfId={userId}
                group={group}
                ability={ability}
                admin={admin}
                tab={ability.canReviewAppeals || reportsTab !== "appeals" ? reportsTab : "open"}
                onTab={setReportsTab}
                open={openReports}
                cards={reportCards}
                appeals={appeals}
              />
            )}
          </div>
        </div>
      </DialogContent>
      <GroupSettingsConfirm
        open={leaving === "leave"}
        testId="group-settings-leave-dialog"
        title={i18n._(msg({ message: `Leave ${ph({ name: group.name })}?` }))}
        body={
          group.visibility === "private"
            ? t`You’ll need a new invite link to join again.`
            : t`You can join again anytime.`
        }
        confirmLabel={t`Leave`}
        variant="destructive"
        onOpenChange={(next) => !next && setLeaving(null)}
        onConfirm={() => {
          setLeaving(null);
          onLeave();
        }}
      />
      <GroupSettingsConfirm
        open={leaving === "leave-owner"}
        testId="group-settings-leave-owner-dialog"
        title={t`Transfer ownership first`}
        body={i18n._(
          msg({
            message: `You own ${ph({ name: group.name })}. Make another member the owner before you leave, or dissolve the group.`,
          }),
        )}
        confirmLabel={t`Choose new owner`}
        variant="primary"
        onOpenChange={(next) => !next && setLeaving(null)}
        onConfirm={() => {
          setLeaving(null);
          go("members");
          setTransferHint(true);
        }}
      />
    </Dialog>
  );
}
