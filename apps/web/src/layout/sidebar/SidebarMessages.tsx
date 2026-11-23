/**
 * Sidebar 的私信分区（ADR-0252 §10 / §6，SIGLA-2134 / 2140）：收件箱 WS 实时推来的会话行——对方头像 / 名字 /
 * 最后一条预览 / 时间 / 未读数；置顶与静音带小图标，行尾菜单可置顶、按 1 小时 / 8 小时 / 永久静音、清空记录。
 * 照稿还原（SIGLA-2149）：Requests 档分「Requests」「Possible spam」两段（ADR-0252 §3 的两格），
 * Clear history… 先确认。窄栏（rail）只放主列表。
 */
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Plural, useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";
import { BellOff, MoreHorizontal, Pin, Trash2, UsersRound } from "lucide-react";

import { conversationUnreadHint, conversationUnreadLabel } from "@sigla/conversation-store";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useDmInbox,
  useDmSession,
  useGroupHeads,
  useInboxEntryMuted,
  useInboxMuteClock,
  useRespondGroupInvitation,
  type DmMuteDuration,
  type GroupHeadView,
  type GroupInboxEntryView,
  type InboxEntryView,
} from "@sigla/social";
import {
  groupActivityAt,
  groupInviterLookupId,
  groupInviterNameOf,
  groupLatestMessageAt,
  groupListAvatarOf,
  groupListRowStateOf,
  inboxEntryUnreadCount,
  isInboxPinLimitError,
} from "@sigla/social/shell";
import { cn } from "@sigla/uikit";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@sigla/uikit/ui/alert-dialog";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { toast } from "@sigla/uikit/ui/sonner";

import { PublicUserAvatar } from "@/account";
import { formatBotListTime } from "@/pages/bot/home/botListTime";
import { useDmPeer } from "@/platform/social/useDmPeer";

import { SidebarGroupAvatar } from "./SidebarGroupAvatar";
import { RailTip } from "./SidebarItems";

type MessagesMode = "all" | "people" | "requests" | "groups";

type ChatRow =
  | { readonly kind: "dm"; readonly entry: InboxEntryView }
  | {
      readonly kind: "group";
      readonly entry: GroupInboxEntryView;
      readonly head: GroupHeadView | undefined;
    };

export function SidebarMessages({
  rail,
  mode = "all",
  visible = true,
  onNavigate,
}: {
  readonly rail: boolean;
  /** all = 私信 + 已加入的群；people = 只看私信；requests = 群邀请 + 请求箱 + 可能是垃圾；groups = 已加入的群。 */
  readonly mode?: MessagesMode;
  readonly visible?: boolean;
  readonly onNavigate?: (() => void) | undefined;
}) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const session = useDmSession();
  const inbox = useDmInbox(session, ACTIVE_MARKET_DATA_DEMAND);
  // 列表可见时才拉群头（ADR-0281 §5）；窄栏也是列表，照拉。
  const heads = useGroupHeads(session, ACTIVE_MARKET_DATA_DEMAND, visible);
  if (!visible) return null;
  const reportError = (error: unknown) => {
    if (isInboxPinLimitError(error))
      toast.error(t`You can pin up to 5 conversations. Unpin one first.`);
    else toast.error(t`Couldn’t update this conversation. Please try again.`);
  };
  const rowOf = (entry: InboxEntryView) => (
    <DmRow
      key={entry.conversationId}
      entry={entry}
      rail={rail}
      onNavigate={onNavigate}
      onPin={() => void inbox.pin(entry.conversationId, entry.pinnedAt === null).catch(reportError)}
      onMute={(duration) => void inbox.mute(entry.conversationId, duration).catch(reportError)}
      onClear={() => void inbox.clearHistory(entry.conversationId).catch(reportError)}
    />
  );
  const groupRowOf = (entry: GroupInboxEntryView) => (
    <GroupRow
      key={entry.groupId}
      entry={entry}
      head={heads.heads.get(entry.groupId)}
      rail={rail}
      onNavigate={onNavigate}
      onPin={() => void inbox.pinGroup(entry.groupId, entry.pinnedAt === null).catch(reportError)}
    />
  );
  // 统一列表（ADR-0281 §4）：置顶优先，再按 activityAt——群的排序键按通知级别算，热门群不会压住私信。
  const dmRows: ChatRow[] = inbox.primary.map((entry) => ({ kind: "dm", entry }));
  const joinedGroups = inbox.groups.filter((entry) => entry.state !== "invited");
  const invitedGroups = inbox.groups.filter((entry) => entry.state === "invited");
  const groupRows: ChatRow[] = joinedGroups.map((entry) => ({
    kind: "group",
    entry,
    head: heads.heads.get(entry.groupId),
  }));
  const merged = [...dmRows, ...groupRows].sort((a, b) => {
    const at = a.kind === "dm" ? a.entry.lastMessageAt : groupActivityAt(a.entry, a.head);
    const bt = b.kind === "dm" ? b.entry.lastMessageAt : groupActivityAt(b.entry, b.head);
    const key = (row: ChatRow) =>
      row.kind === "dm" ? `dm:${row.entry.conversationId}` : `group:${row.entry.groupId}`;
    return (
      (b.entry.pinnedAt ?? "").localeCompare(a.entry.pinnedAt ?? "") ||
      (bt ?? "").localeCompare(at ?? "") ||
      key(a).localeCompare(key(b))
    );
  });
  const rowView = (row: ChatRow) => (row.kind === "dm" ? rowOf(row.entry) : groupRowOf(row.entry));
  if (rail) {
    if (merged.length === 0) return null;
    return (
      <>
        <div className="my-2.5 h-px w-6 bg-[var(--border)]" aria-hidden="true" />
        <div
          className="flex min-h-0 flex-col items-center gap-1.5 overflow-y-auto"
          data-testid="sidebar-messages"
        >
          {merged.map(rowView)}
        </div>
      </>
    );
  }
  // Groups 筛选恒有「发现群」入口；没有已加入的群时给空态（ADR-0284 §5）。
  if (mode === "groups") {
    return (
      <div className="flex min-h-0 flex-col" data-testid="sidebar-messages">
        <div className="mt-3 flex min-h-0 flex-col" data-section={t`Groups`}>
          <div className="flex h-7 items-center pr-1 pl-2.5">
            <span className="text-muted-foreground text-label flex-1">{t`Groups`}</span>
          </div>
          <div className="flex min-h-0 flex-col gap-px overflow-y-auto">
            {groupRows.length > 0 ? (
              // 与 All 同一排序（置顶优先，再按 activityAt），稿 `web-chats-groups` 的 Groups 档同序。
              merged.filter((row) => row.kind === "group").map(rowView)
            ) : (
              <p className="text-muted-foreground text-label px-2.5 py-3">{t`No groups yet.`}</p>
            )}
            {/* 群目录页在主区时高亮（稿 `web-sidebar` discoverActive）：Link 自带 active 判定。 */}
            <Link
              to="/$locale/groups/discover"
              params={{ locale }}
              onClick={onNavigate}
              className="hover:bg-fill rounded-control text-body data-[status=active]:bg-fill flex items-center gap-2.5 py-1.5 pr-7 pl-2"
              data-testid="sidebar-discover-groups"
            >
              <span className="bg-fill-2 text-muted-foreground flex size-5 shrink-0 items-center justify-center rounded-full">
                <UsersRound className="size-3" aria-hidden="true" />
              </span>
              <span className="truncate">{t`Discover groups`}</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }
  const sections =
    mode === "requests"
      ? [
          ...(invitedGroups.length > 0
            ? [
                {
                  title: t`Group invites`,
                  entries: invitedGroups.map((entry) => (
                    <GroupInviteRow
                      key={entry.groupId}
                      entry={entry}
                      rail={rail}
                      onNavigate={onNavigate}
                    />
                  )),
                },
              ]
            : []),
          ...(inbox.requests.length > 0
            ? [{ title: t`Requests`, entries: inbox.requests.map(rowOf) }]
            : []),
          ...(inbox.spam.length > 0
            ? [{ title: t`Possible spam`, entries: inbox.spam.map(rowOf) }]
            : []),
        ]
      : mode === "people"
        ? dmRows.length > 0
          ? [{ title: t`Messages`, entries: dmRows.map(rowView) }]
          : []
        : merged.length > 0
          ? [{ title: t`Messages`, entries: merged.map(rowView) }]
          : [];
  if (sections.length === 0) return null;
  return (
    <div className="flex min-h-0 flex-col" data-testid="sidebar-messages">
      {sections.map((section) => (
        <div
          key={section.title}
          className="mt-3 flex min-h-0 flex-col"
          data-section={section.title}
        >
          <div className="flex h-7 items-center pr-1 pl-2.5">
            <span className="text-muted-foreground text-label flex-1">{section.title}</span>
          </div>
          <div className="flex min-h-0 flex-col gap-px overflow-y-auto">{section.entries}</div>
        </div>
      ))}
    </div>
  );
}

/**
 * Requests 分区里的群邀请行（ADR-0281 §2，SIGLA-2307；照稿 SIGLA-2332）：群资料快照（名称 / 图标 / 可见性 /
 * 成员数 / 邀请人，邀请发出那一刻写进收件箱）+ 接受 / 拒绝；不计未读、不推送。
 */
function GroupInviteRow({
  entry,
  rail,
  onNavigate,
}: {
  readonly entry: GroupInboxEntryView;
  readonly rail: boolean;
  readonly onNavigate?: (() => void) | undefined;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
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
  const time =
    entry.invitedAt == null ? "" : formatBotListTime(entry.invitedAt, i18n.locale, t`Yesterday`);
  const [pending, setPending] = useState(false);
  const act = (accept: boolean) => {
    if (entry.invitationId == null) return;
    setPending(true);
    void respond(entry.groupId, entry.invitationId, accept).finally(() => setPending(false));
  };
  if (rail) {
    return (
      <RailTip label={entry.name}>
        <Link
          to="/$locale/groups/$groupId"
          params={{ locale, groupId: entry.groupId }}
          onClick={() => onNavigate?.()}
          className="rounded-container flex h-9 w-10 items-center justify-center"
          data-testid={`sidebar-group-invite-${entry.groupId}`}
        >
          <SidebarGroupAvatar view={avatar} size={26} />
        </Link>
      </RailTip>
    );
  }
  return (
    <div
      className="rounded-control flex flex-col gap-1.5 p-2"
      data-testid={`sidebar-group-invite-${entry.groupId}`}
    >
      <Link
        to="/$locale/groups/$groupId"
        params={{ locale, groupId: entry.groupId }}
        onClick={() => onNavigate?.()}
        aria-label={`${entry.name} · ${t`Group invite`}`}
        className="flex min-w-0 items-center gap-2.5"
      >
        <SidebarGroupAvatar view={avatar} size={28} />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-1">
            <span className="text-body min-w-0 flex-1 truncate font-medium">{entry.name}</span>
            <span className="text-muted-foreground text-caption shrink-0">{time}</span>
          </span>
          <span
            className="text-muted-foreground text-caption truncate"
            data-testid="sidebar-group-invite-meta"
          >
            {meta}
          </span>
          {inviterName !== null && (
            <span
              className="text-muted-foreground text-caption truncate"
              data-testid="sidebar-group-invite-by"
            >
              {i18n._(msg({ message: `Invited by ${ph({ inviterName })}` }))}
            </span>
          )}
        </span>
      </Link>
      <div className="flex gap-1.5 pl-[38px]">
        <Button
          type="button"
          size="small"
          variant="primary"
          aria-label={i18n._(msg({ message: `Accept invite to ${ph({ groupName: entry.name })}` }))}
          disabled={pending || entry.invitationId == null}
          data-testid={`group-invite-accept-${entry.groupId}`}
          onClick={() => act(true)}
        >
          {t`Accept`}
        </Button>
        <Button
          type="button"
          size="small"
          variant="ghost"
          aria-label={i18n._(
            msg({ message: `Decline invite to ${ph({ groupName: entry.name })}` }),
          )}
          disabled={pending || entry.invitationId == null}
          data-testid={`group-invite-decline-${entry.groupId}`}
          onClick={() => act(false)}
        >
          {t`Decline`}
        </Button>
      </div>
    </div>
  );
}

function GroupRow({
  entry,
  head,
  rail,
  onNavigate,
  onPin,
}: {
  readonly entry: GroupInboxEntryView;
  readonly head: GroupHeadView | undefined;
  readonly rail: boolean;
  readonly onNavigate?: (() => void) | undefined;
  readonly onPin: () => void;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const groupPage = useParams({ from: "/$locale/groups_/$groupId", shouldThrow: false });
  const active = groupPage?.groupId === entry.groupId;
  const pinned = entry.pinnedAt !== null;
  // 限时静音到期前按 none（SIGLA-2293），到期那一刻时钟自己走一格。
  const nowMs = useInboxMuteClock([entry]);
  // 行状态（SIGLA-2332）：正看着的群不算未读；归档（条目或群头任一）不计新未读、挂 Archived；生效级别 none 挂静音。
  const {
    notify,
    quiet,
    archived,
    unreadCount: unread,
    mentionCount,
  } = groupListRowStateOf(entry, head, nowMs, active);
  // 未读样式按通知级别选（ADR-0281 §6）：all = 数字（99+），mentions = @ 数或点，none = 只显示 @ 数。
  const hint = conversationUnreadHint({ notify, unreadCount: unread, mentionCount });
  const badge = conversationUnreadLabel(hint);
  const showsUnread = hint.kind !== "none";
  const avatar = groupListAvatarOf(head, entry.name);
  const latestAt = head === undefined ? null : groupLatestMessageAt(head);
  const time = latestAt === null ? "" : formatBotListTime(latestAt, i18n.locale, t`Yesterday`);
  const label = [
    entry.name,
    ...(avatar.official ? [t`Official`] : []),
    ...(showsUnread ? [t`Unread`] : []),
    ...(quiet ? [t`Muted`] : []),
    ...(archived ? [t`Archived`] : []),
  ].join(" · ");
  const link = (
    <Link
      to="/$locale/groups/$groupId"
      params={{ locale, groupId: entry.groupId }}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      data-testid={`sidebar-group-${entry.groupId}`}
      data-unread={unread}
      onClick={() => onNavigate?.()}
      className={cn(
        "hover:bg-fill focus-visible:ring-ring/50 rounded-control text-body relative flex items-center focus-visible:ring-2",
        rail
          ? "rounded-container h-9 w-10 justify-center"
          : "min-h-[44px] gap-2.5 py-1.5 pr-7 pl-2",
        active && "bg-fill",
      )}
    >
      <SidebarGroupAvatar view={avatar} size={rail ? 26 : 20} />
      {rail ? (
        showsUnread && (
          <span
            aria-hidden="true"
            className="bg-info ring-background absolute top-[5px] right-[6px] size-[7px] rounded-full ring-2"
          />
        )
      ) : (
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-2">
            {pinned && (
              <Pin className="text-muted-foreground size-3 shrink-0" aria-label={t`Pinned`} />
            )}
            <span className={cn("min-w-0 truncate", showsUnread ? "font-medium" : "font-normal")}>
              {entry.name}
            </span>
            {quiet && (
              <BellOff
                className="text-muted-foreground size-3 shrink-0"
                data-testid="sidebar-group-muted"
                aria-hidden="true"
              />
            )}
            {archived && (
              <span
                data-testid="sidebar-group-archived"
                className="bg-fill-2 text-muted-foreground text-caption shrink-0 rounded-full px-[5px]"
              >
                {t`Archived`}
              </span>
            )}
            <span className="flex-1" />
            <span
              className="text-muted-foreground text-caption shrink-0"
              data-testid="sidebar-group-time"
            >
              {time}
            </span>
          </span>
          <span className="flex items-center gap-2">
            <span
              className="text-muted-foreground text-caption min-w-0 flex-1 truncate"
              data-testid="sidebar-group-preview"
            >
              {head?.latest?.preview ?? null}
            </span>
            {badge !== null && (
              <span
                data-testid={
                  hint.kind === "mentions" ? "sidebar-group-mentions" : "sidebar-group-unread"
                }
                className="bg-primary text-primary-foreground text-caption min-w-4 shrink-0 rounded-full px-1 text-center leading-4 font-semibold tabular-nums"
              >
                {badge}
              </span>
            )}
            {hint.kind === "dot" && (
              <span
                data-testid="sidebar-group-unread-dot"
                aria-hidden="true"
                className="bg-info size-[7px] shrink-0 rounded-full"
              />
            )}
          </span>
        </span>
      )}
    </Link>
  );
  if (rail) return <RailTip label={entry.name}>{link}</RailTip>;
  return (
    <div className="group relative">
      {link}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            aria-label={t`Group actions`}
            data-testid={`sidebar-group-actions-${entry.groupId}`}
            className="text-muted-foreground hover:text-foreground rounded-control absolute top-1.5 right-1 size-6 p-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
          >
            <MoreHorizontal className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem data-testid={`sidebar-group-pin-${entry.groupId}`} onSelect={onPin}>
            <Pin />
            {pinned ? t`Unpin` : t`Pin`}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function DmRow({
  entry,
  rail,
  onNavigate,
  onPin,
  onMute,
  onClear,
}: {
  readonly entry: InboxEntryView;
  readonly rail: boolean;
  readonly onNavigate?: (() => void) | undefined;
  readonly onPin: () => void;
  readonly onMute: (duration: DmMuteDuration | null) => void;
  readonly onClear: () => void;
}) {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const [confirmClear, setConfirmClear] = useState(false);
  // 只认私信页：个人页 /users/$userId 同名参数不算「正在看这条会话」
  const dmPage = useParams({ from: "/$locale/messages_/$userId", shouldThrow: false });
  const peerId = entry.peerId ?? "";
  const peer = useDmPeer(peerId);
  const active = dmPage?.userId === peerId;
  // 正看着的会话不算未读（已读回写到收件箱前的那一瞬）
  // 消息请求不计未读（SIGLA-2137）
  const unread = active ? 0 : inboxEntryUnreadCount(entry);
  const pinned = entry.pinnedAt !== null;
  // 静音按到期判，到期那一刻图标自己消失（SIGLA-2143）
  const muted = useInboxEntryMuted(entry);
  // 未读样式按通知级别选（ADR-0281 §6）：私信只有 all / none，静音映射为 none。
  const hint = conversationUnreadHint({
    notify: muted ? "none" : "all",
    unreadCount: unread,
    mentionCount: 0,
  });
  const badge = conversationUnreadLabel(hint);
  const showsUnread = hint.kind !== "none";
  const time =
    entry.lastMessageAt === null
      ? ""
      : formatBotListTime(entry.lastMessageAt, i18n.locale, t`Yesterday`);
  const label = showsUnread ? `${peer.name} · ${t`Unread`}` : peer.name;
  const avatar = peer.user ? (
    <PublicUserAvatar avatar={peer.user.avatar} className={rail ? "size-[26px]" : "size-5"} />
  ) : (
    <span className={cn("bg-fill-2 shrink-0 rounded-full", rail ? "size-[26px]" : "size-5")} />
  );
  const link = (
    <Link
      to="/$locale/messages/$userId"
      params={{ locale, userId: peerId }}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      data-testid={`sidebar-dm-${peerId}`}
      data-unread={unread}
      onClick={() => onNavigate?.()}
      className={cn(
        "hover:bg-fill focus-visible:ring-ring/50 rounded-control text-body relative flex items-center focus-visible:ring-2",
        rail
          ? "rounded-container h-9 w-10 justify-center"
          : "min-h-[44px] gap-2.5 py-1.5 pr-7 pl-2",
        active && "bg-fill",
      )}
    >
      {avatar}
      {rail ? (
        showsUnread && (
          <span
            aria-hidden="true"
            className="bg-info ring-background absolute top-[5px] right-[6px] size-[7px] rounded-full ring-2"
          />
        )
      ) : (
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-2">
            {pinned && (
              <Pin className="text-muted-foreground size-3 shrink-0" aria-label={t`Pinned`} />
            )}
            <span
              className={cn("min-w-0 flex-1 truncate", unread > 0 ? "font-medium" : "font-normal")}
            >
              {peer.name}
            </span>
            {muted && (
              <BellOff className="text-muted-foreground size-3 shrink-0" aria-label={t`Muted`} />
            )}
            <span
              className="text-muted-foreground text-caption shrink-0"
              data-testid="sidebar-dm-time"
            >
              {time}
            </span>
          </span>
          <span className="flex items-center gap-2">
            <span
              className="text-muted-foreground text-caption min-w-0 flex-1 truncate"
              data-testid="sidebar-dm-preview"
            >
              {entry.lastMessageUnsent
                ? t({ message: "Message unsent", context: "conversation-preview" })
                : (entry.preview ?? (entry.lastMessageHasImage === true ? t`Photo` : null))}
            </span>
            {badge !== null && (
              <span
                data-testid="sidebar-dm-unread"
                className="bg-primary text-primary-foreground text-caption min-w-4 shrink-0 rounded-full px-1 text-center leading-4 font-semibold tabular-nums"
              >
                {badge}
              </span>
            )}
            {hint.kind === "dot" && (
              <span
                data-testid="sidebar-dm-unread-dot"
                aria-hidden="true"
                className="bg-info size-[7px] shrink-0 rounded-full"
              />
            )}
          </span>
        </span>
      )}
    </Link>
  );
  if (rail) {
    return (
      <RailTip label={peer.name} meta={unread > 0 ? t`Unread` : undefined}>
        {link}
      </RailTip>
    );
  }
  return (
    <div className="group relative">
      {link}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            aria-label={t`Conversation actions`}
            data-testid={`sidebar-dm-actions-${peerId}`}
            className="text-muted-foreground hover:text-foreground rounded-control absolute top-1.5 right-1 size-6 p-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
          >
            <MoreHorizontal className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem data-testid={`sidebar-dm-pin-${peerId}`} onSelect={onPin}>
            <Pin />
            {pinned ? t`Unpin` : t`Pin`}
          </DropdownMenuItem>
          <DropdownMenuItem
            data-testid={`sidebar-dm-mute-1h-${peerId}`}
            onSelect={() => onMute("1h")}
          >
            <BellOff />
            {t`Mute for 1 hour`}
          </DropdownMenuItem>
          <DropdownMenuItem
            data-testid={`sidebar-dm-mute-8h-${peerId}`}
            onSelect={() => onMute("8h")}
          >
            <BellOff />
            {t`Mute for 8 hours`}
          </DropdownMenuItem>
          <DropdownMenuItem
            data-testid={`sidebar-dm-mute-forever-${peerId}`}
            onSelect={() => onMute("forever")}
          >
            <BellOff />
            {t`Mute forever`}
          </DropdownMenuItem>
          {muted && (
            <DropdownMenuItem
              data-testid={`sidebar-dm-unmute-${peerId}`}
              onSelect={() => onMute(null)}
            >
              <BellOff />
              {t`Unmute`}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            data-testid={`sidebar-dm-clear-${peerId}`}
            onSelect={() => setConfirmClear(true)}
          >
            <Trash2 />
            {t`Clear history…`}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirmClear} onOpenChange={setConfirmClear}>
        <AlertDialogContent size="sm" draggable={false}>
          <AlertDialogHeader>
            <AlertDialogTitle>{t`Clear chat history?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {i18n._(
                msg({
                  message: `This clears the conversation for you only. ${ph({ peerName: peer.name })} keeps their history.`,
                }),
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel size="small">{t`Cancel`}</AlertDialogCancel>
            <AlertDialogAction
              size="small"
              variant="destructive"
              data-testid={`sidebar-dm-clear-confirm-${peerId}`}
              onClick={(event) => {
                event.preventDefault();
                setConfirmClear(false);
                onClear();
              }}
            >
              {t`Clear history`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
