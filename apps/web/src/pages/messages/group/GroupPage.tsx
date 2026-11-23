// 群页（SIGLA-2289 曳光弹）：`/groups/<groupId>` 即群链接，任何登录用户打开都能看（公开群的访客），加入后能发。
// 视觉钉稿前复用私信会话页的模板与渲染器（照稿还原归 SIGLA-2318）。
// 门（SIGLA-2335 照 `web-group-gates` 稿）：被封禁 / 被移出私密群只留群头 + 处置面板（原因 · 日期 · 申诉期 + Appeal），
// 不存在连群名也不给（Discover groups 去群目录）；社区规则门不再整页拦截，只换输入区（见 GroupThread）。
import { useState } from "react";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Ban, Flag, Link2, Settings, UsersRound } from "lucide-react";

import type { ChatMessageView } from "@sigla/chat-kernel";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useDmInbox,
  useDmSession,
  useGroupAppeals,
  useGroupConversation,
  useGroupThreadStatus,
  useMyBlockedIds,
  useNoticeReason,
  type GroupNoticeBanner,
  type GroupPageGate,
  type GroupSettingsSectionKey,
  type ReportReason,
} from "@sigla/social";
import { dayLabel, groupPageGateOf, groupPageIsBare, lastReadChannelId } from "@sigla/social/shell";
import { Button } from "@sigla/uikit/ui/button";
import { toast } from "@sigla/uikit/ui/sonner";

import { ConversationTemplate } from "@/layout/templates/ConversationTemplate";
import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";
import { ThreadSkeleton } from "@/platform/chat/ThreadSkeleton";
import { useDmPeer } from "@/platform/social/useDmPeer";

import { DmReportDialog } from "../DmReportDialog";
import { GroupAppealDialog } from "./GroupAppealDialog";
import { GroupGateIcon, GroupGatePanel } from "./GroupGatePanel";
import { GroupNotifyMenu } from "./GroupNotifyMenu";
import { GroupThread } from "./GroupThread";
import { GroupSettingsDialog } from "./settings/GroupSettingsDialog";

export function GroupPage() {
  const { groupId } = useParams({ from: "/$locale/groups_/$groupId" });
  const session = useDmSession();

  // 未登录也能打开公开群（SIGLA-2297）：访客态只读，加入时走登录门。
  if (session === null) return <GuestGroup groupId={groupId} />;
  return (
    <SignedInGroup key={`${session.userId}:${groupId}`} userId={session.userId} groupId={groupId} />
  );
}

function GuestGroup({ groupId }: { readonly groupId: string }) {
  const { t } = useLingui();
  const openLogin = useOpenLoginDialog();
  const group = useGroupConversation(null, groupId, ACTIVE_MARKET_DATA_DEMAND);
  const info = group.group;
  const gate = groupPageGateOf({ status: group.status, view: info, notices: [] });
  const bare = groupPageIsBare(gate);

  const copyLink = () => {
    void navigator.clipboard.writeText(window.location.href).then(
      () => toast.success(t`Group link copied.`),
      () => toast.error(t`Couldn’t copy the link.`),
    );
  };

  return (
    <ConversationTemplate
      data-testid="group-page"
      title={<GroupTitle gate={gate} name={info?.name ?? null} />}
      leading={gate.kind === "not-found" ? <GroupNotFoundGlyph /> : undefined}
      subtitle={
        info === null || bare ? undefined : (
          <GroupSubtitle memberCount={info.memberCount} online={group.online} />
        )
      }
      actions={
        info === null || bare ? null : (
          <Button
            type="button"
            size="small"
            variant="ghost"
            data-testid="group-copy-link"
            leftIcon={<Link2 className="size-4" />}
            onClick={copyLink}
          >
            {t`Copy link`}
          </Button>
        )
      }
    >
      {group.status === "loading" ? (
        <>
          <ThreadSkeleton column="mx-auto w-full max-w-[720px]" compact={false} />
          <div className="flex-1" />
        </>
      ) : gate.kind === "not-found" ? (
        <GroupNotFoundPanel />
      ) : group.status === "error" ? (
        <GroupGatePanel
          testId="group-error"
          message={t`Couldn’t open this group. Check your connection and try again.`}
        >
          <Button type="button" size="small" variant="outline" onClick={group.reload}>
            {t`Try again`}
          </Button>
        </GroupGatePanel>
      ) : (
        <GroupThread
          selfId=""
          group={group}
          joinError={null}
          mentions={[]}
          onJoin={() => openLogin()}
          signedOut
        />
      )}
    </ConversationTemplate>
  );
}

function SignedInGroup({ userId, groupId }: { readonly userId: string; readonly groupId: string }) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const { locale } = useParams({ from: "/$locale" });
  // 打开落到上次看的频道（ADR-0281 §1）：游标在本人收件箱 DO 里。
  const inbox = useDmInbox({ userId }, ACTIVE_MARKET_DATA_DEMAND);
  const entry = inbox.groups.find((candidate) => candidate.groupId === groupId);
  const preferredChannelId = entry === undefined ? null : lastReadChannelId(entry);
  const group = useGroupConversation(
    { userId },
    groupId,
    ACTIVE_MARKET_DATA_DEMAND,
    preferredChannelId,
  );
  const [joinError, setJoinError] = useState<string | null>(null);
  // 门（被封禁 / 被移出私密群 / 不存在）：判定在内核，面板上的处置取挂着的那条通知（带申诉状态）。
  const appeals = useGroupAppeals(userId, true);
  const threadStatus = useGroupThreadStatus(group.group, appeals.byDisposition);
  const gate = groupPageGateOf({
    status: group.status,
    view: group.group,
    notices: threadStatus.notices,
  });
  const bare = groupPageIsBare(gate);
  const [panelAppeal, setPanelAppeal] = useState<GroupNoticeBanner | null>(null);
  const [reportMode, setReportMode] = useState<"message" | "user" | "group" | null>(null);
  const [reportTarget, setReportTarget] = useState<ChatMessageView | null>(null);
  // 群管理面板的当前分区；null = 关着（防突袭横幅 Review 直达 Moderation）。
  const [settingsSection, setSettingsSection] = useState<GroupSettingsSectionKey | null>(null);
  const blockedIds = useMyBlockedIds(userId);
  // 举报用户弹窗标题写 @handle（照 `web-group-report` 稿）。
  const reportPeer = useDmPeer(reportMode === "user" ? (reportTarget?.author.id ?? "") : "");

  const copyLink = () => {
    void navigator.clipboard.writeText(window.location.href).then(
      () => toast.success(t`Group link copied.`),
      () => toast.error(t`Couldn’t copy the link.`),
    );
  };
  const leave = () => {
    void group.leave().then((error) => {
      if (error === "OWNER_MUST_TRANSFER") toast.error(t`Owners can’t leave their own group.`);
      else if (error !== null) toast.error(t`Couldn’t leave this group. Try again.`);
      else void navigate({ to: "/$locale/bot", params: { locale } });
    });
  };

  const info = group.group;
  const reportProblem = t`Couldn’t send the report. Try again.`;
  const sendReport = async (reason: ReportReason) => {
    if (reportMode === "group") {
      const error = await group.reportGroup(reason);
      if (error === null) toast.success(t`Report sent.`);
      else if (error === "REPORT_LIMIT") toast.error(t`You’ve reached today’s report limit.`);
      else toast.error(reportProblem);
      return error === null;
    }
    if (reportMode === "user") {
      const targetUserId = reportTarget?.author.id ?? null;
      if (targetUserId === null) return false;
      const error = await group.reportUser(targetUserId, reason);
      if (error === null) toast.success(t`Report sent.`);
      else if (error === "REPORT_LIMIT") toast.error(t`You’ve reached today’s report limit.`);
      else toast.error(reportProblem);
      return error === null;
    }
    const seq = reportTarget?.seq ?? null;
    if (seq === null) return false;
    const error = await group.reportMessage(seq, reason);
    if (error === null) toast.success(t`Report sent.`);
    else if (error === "REPORT_LIMIT") toast.error(t`You’ve reached today’s report limit.`);
    else toast.error(reportProblem);
    return error === null;
  };
  const memberCount = info?.memberCount ?? 0;
  const online = group.online;

  return (
    <ConversationTemplate
      data-testid="group-page"
      title={<GroupTitle gate={gate} name={info?.name ?? null} />}
      leading={gate.kind === "not-found" ? <GroupNotFoundGlyph /> : undefined}
      subtitle={
        info === null || bare ? undefined : (
          <GroupSubtitle memberCount={memberCount} online={online} />
        )
      }
      actions={
        info === null || bare ? null : (
          <div className="flex items-center gap-2">
            {entry !== undefined && group.role !== null && (
              <GroupNotifyMenu
                entry={entry}
                onNotify={(notify) =>
                  void inbox
                    .setGroupNotify(groupId, notify)
                    .catch(() => toast.error(t`Couldn’t update notifications. Try again.`))
                }
                onMute={(duration) =>
                  void inbox
                    .muteGroup(groupId, duration)
                    .catch(() => toast.error(t`Couldn’t update notifications. Try again.`))
                }
              />
            )}
            {group.role !== null && (
              <Button
                type="button"
                size="small"
                iconOnly
                variant="ghost"
                data-testid="group-settings-open"
                aria-label={t`Group settings`}
                title={t`Group settings`}
                className="text-muted-foreground"
                onClick={() => setSettingsSection("profile")}
              >
                <Settings className="size-4" />
              </Button>
            )}
            <Button
              type="button"
              size="small"
              variant="ghost"
              data-testid="group-report-open"
              leftIcon={<Flag className="size-4" />}
              onClick={() => setReportMode("group")}
            >
              {t`Report`}
            </Button>
            <Button
              type="button"
              size="small"
              variant="ghost"
              data-testid="group-copy-link"
              leftIcon={<Link2 className="size-4" />}
              onClick={copyLink}
            >
              {t`Copy link`}
            </Button>
            {group.role !== null && group.role !== "owner" && (
              <Button
                type="button"
                size="small"
                variant="outline"
                data-testid="group-leave"
                disabled={group.membershipPending}
                onClick={leave}
              >
                {t`Leave`}
              </Button>
            )}
          </div>
        )
      }
    >
      {group.status === "loading" ? (
        <>
          <ThreadSkeleton column="mx-auto w-full max-w-[720px]" compact={false} />
          <div className="flex-1" />
        </>
      ) : gate.kind === "not-found" ? (
        <GroupNotFoundPanel />
      ) : group.status === "error" ? (
        <GroupGatePanel
          testId="group-error"
          message={t`Couldn’t open this group. Check your connection and try again.`}
        >
          <Button type="button" size="small" variant="outline" onClick={group.reload}>
            {t`Try again`}
          </Button>
        </GroupGatePanel>
      ) : gate.kind === "sanctioned" ? (
        <GroupSanctionPanel gate={gate} onAppeal={setPanelAppeal} />
      ) : (
        <GroupThread
          selfId={userId}
          group={group}
          joinError={joinError}
          mentions={entry?.mentions ?? []}
          onJoin={() => void group.join().then(setJoinError)}
          blockedIds={blockedIds}
          onReport={(item) => {
            setReportTarget(item);
            setReportMode("message");
          }}
          onReportUser={(item) => {
            setReportTarget(item);
            setReportMode("user");
          }}
          onOpenSettings={() => setSettingsSection("moderation")}
        />
      )}
      <DmReportDialog
        key={reportMode ?? "closed"}
        open={reportMode !== null}
        mode={reportMode ?? "message"}
        targetName={
          reportMode === "user"
            ? reportPeer.user?.username
              ? `@${reportPeer.user.username}`
              : t`this user`
            : (info?.name ?? t`this group`)
        }
        onClose={() => {
          setReportMode(null);
          setReportTarget(null);
        }}
        onReport={sendReport}
      />
      {info !== null && (
        <GroupAppealDialog
          banner={panelAppeal}
          group={info}
          appeals={appeals}
          onClose={() => setPanelAppeal(null)}
        />
      )}
      {info !== null && info.myRole !== null && (
        <GroupSettingsDialog
          section={settingsSection}
          onSection={setSettingsSection}
          onClose={() => setSettingsSection(null)}
          userId={userId}
          group={info}
          onLeave={leave}
        />
      )}
    </ConversationTemplate>
  );
}

/** 群头标题：不存在连群名也不给（照稿 title = Group）。 */
function GroupTitle({
  gate,
  name,
}: {
  readonly gate: GroupPageGate;
  readonly name: string | null;
}) {
  const { t } = useLingui();
  return (
    <span data-testid="group-title">
      {gate.kind === "not-found" || name === null ? t`Group` : name}
    </span>
  );
}

/** 群头副标题：人数 · 在线数（只留群头的门不显示）。 */
function GroupSubtitle({
  memberCount,
  online,
}: {
  readonly memberCount: number;
  readonly online: number | null;
}) {
  return (
    <span className="flex items-center gap-1.5">
      <span data-testid="group-members">
        <Plural value={memberCount} one="# member" other="# members" />
      </span>
      {online !== null && (
        <>
          <span aria-hidden>·</span>
          <span data-testid="group-online">
            <Trans>{online} online</Trans>
          </span>
        </>
      )}
    </span>
  );
}

/** 不存在时群头的人群图标（照稿 headerLeading）。 */
function GroupNotFoundGlyph() {
  return (
    <span
      aria-hidden="true"
      className="bg-fill-2 text-muted-foreground flex size-6.5 items-center justify-center rounded-full"
    >
      <UsersRound className="size-3.5" />
    </span>
  );
}

/** 不存在 / 私密群对非成员（同答）：一句说明 + Discover groups（群目录）。 */
function GroupNotFoundPanel() {
  const { t } = useLingui();
  const navigate = useNavigate();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <GroupGatePanel
      testId="group-not-found"
      message={t`This group doesn’t exist or isn’t available.`}
    >
      <Button
        type="button"
        size="small"
        variant="outline"
        data-testid="group-discover"
        onClick={() => void navigate({ to: "/$locale/groups/discover", params: { locale } })}
      >
        {t`Discover groups`}
      </Button>
    </GroupGatePanel>
  );
}

/** 被封禁 / 被移出私密群：只留群头，整页一句处置 + 原因 · 日期 · 申诉期，可申诉；申诉过后只收起按钮（照稿 banned panel）。 */
function GroupSanctionPanel({
  gate,
  onAppeal,
}: {
  readonly gate: Extract<GroupPageGate, { kind: "sanctioned" }>;
  readonly onAppeal: (banner: GroupNoticeBanner) => void;
}) {
  const { t, i18n } = useLingui();
  const banner = gate.banner;
  const reason = useNoticeReason(banner?.notice.reason ?? "other");
  // 次行整句一条消息（照稿「Reason: spam · Nov 10 · You can appeal until Nov 17.」），语序交给译者。
  const date = dayLabel(i18n, banner?.notice.createdAt) ?? "";
  const appealUntil = dayLabel(i18n, banner?.notice.appealDeadline);
  const sub =
    banner === null
      ? undefined
      : banner.appeal === "available" && appealUntil !== null
        ? t({ message: `Reason: ${reason} · ${date} · You can appeal until ${appealUntil}.` })
        : t({ message: `Reason: ${reason} · ${date}` });
  return (
    <GroupGatePanel
      testId={gate.sanction === "ban" ? "group-banned" : "group-removed"}
      leading={
        <GroupGateIcon>
          <Ban />
        </GroupGateIcon>
      }
      message={
        gate.sanction === "ban"
          ? t`You’re banned from this group.`
          : t`You were removed from this group.`
      }
      sub={sub}
    >
      {banner?.appeal === "available" && (
        <Button
          type="button"
          size="small"
          variant="outline"
          data-testid="group-panel-appeal"
          onClick={() => onAppeal(banner)}
        >
          {t`Appeal`}
        </Button>
      )}
    </GroupGatePanel>
  );
}
