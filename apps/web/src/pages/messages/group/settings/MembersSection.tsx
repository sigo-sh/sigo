// 群设置 · Members（照 `web-group-settings-members` 稿）：服务端分页 + 用户名前缀搜索；Staff / Members / Banned 分组，
// 角色徽章、禁言剩余、⋯ 菜单按我的角色裁（任免 / 转让 / 禁言 / 移出 / 封禁，内核 `groupMemberActionsOf`）。
import { useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useDebounce } from "ahooks";
import { Info, MoreHorizontal, Search } from "lucide-react";

import {
  useGroupBans,
  useGroupMemberList,
  useReasonLabel,
  useRoleLabel,
  type GroupAdmin,
  type GroupBanView,
  type GroupMemberRoleAction,
  type GroupMemberView,
  type GroupSettingsAbilities,
  type GroupView,
} from "@sigla/social";
import {
  dayLabel,
  formatGroupRetryCountdown,
  groupMemberActionsOf,
  groupMemberGroupsOf,
  groupSecondsUntil,
} from "@sigla/social/shell";
import { Button } from "@sigla/uikit/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@sigla/uikit/ui/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@sigla/uikit/ui/input-group";
import { toast } from "@sigla/uikit/ui/sonner";

import { useDmPeer } from "@/platform/social/useDmPeer";

import { GroupSettingsConfirm } from "./GroupSettingsConfirm";
import { MemberSanctionDialog, type MemberSanction } from "./MemberSanctionDialog";
import { PeerAvatar } from "./PeerAvatar";

export function MembersSection({
  selfId,
  group,
  ability,
  admin,
  transferHint,
}: {
  readonly selfId: string;
  readonly group: GroupView;
  readonly ability: GroupSettingsAbilities;
  readonly admin: GroupAdmin;
  readonly transferHint: boolean;
}) {
  const { t, i18n } = useLingui();
  const [query, setQuery] = useState("");
  const searchQuery = useDebounce(query.trim(), { wait: 240 });
  const list = useGroupMemberList(group.groupId, searchQuery, true);
  const bans = useGroupBans(group.groupId, ability.canRemove);
  const [nowMs] = useState(() => Date.now());
  const [sanction, setSanction] = useState<MemberSanction | null>(null);
  const [transfer, setTransfer] = useState<{ userId: string; handle: string } | null>(null);
  const [transferring, setTransferring] = useState(false);
  const searching = searchQuery !== "";
  const { staff, members, staffCount, memberCount } = groupMemberGroupsOf(
    list.members,
    list.staffCount,
    group.memberCount,
  );

  const setRole = (member: GroupMemberView, action: GroupMemberRoleAction) => {
    const role =
      action === "make-moderator" ? "moderator" : action === "make-admin" ? "admin" : "member";
    void admin.setRole(member.userId, role).then((error) => {
      if (error === null) toast.success(t`Member role updated.`);
      else toast.error(t`Couldn’t change the role. Try again.`);
    });
  };
  const unmute = (member: GroupMemberView, handle: string) => {
    void admin.moderateMember(member.userId, "untimeout", { reason: "other" }).then((error) => {
      if (error === null)
        toast.success(i18n._(msg({ message: `${ph({ handle })} can post again.` })));
      else toast.error(t`Couldn’t unmute. Try again.`);
    });
  };
  const rowOf = (member: GroupMemberView) => (
    <MemberRow
      key={member.userId}
      member={member}
      selfId={selfId}
      group={group}
      ability={ability}
      nowMs={nowMs}
      onRole={setRole}
      onSanction={setSanction}
      onUnmute={unmute}
      onTransfer={setTransfer}
    />
  );

  return (
    <div className="flex flex-col gap-4" data-testid="group-settings-members">
      <InputGroup>
        <InputGroupAddon>
          <Search className="text-muted-foreground size-3.5" aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          value={query}
          placeholder={t`Search members`}
          aria-label={t`Search members`}
          data-testid="group-settings-member-search"
          onChange={(event) => setQuery(event.target.value)}
        />
      </InputGroup>
      {transferHint && (
        <div role="status" className="bg-fill-2 rounded-container flex gap-2.5 px-3.5 py-2.5">
          <Info className="text-muted-foreground mt-px size-4 shrink-0" aria-hidden="true" />
          <span className="text-label">
            {t`Choose the new owner from the ⋯ menu next to a member.`}
          </span>
        </div>
      )}
      {list.isLoading ? (
        <span className="text-label text-muted-foreground">{t`Loading members…`}</span>
      ) : searching ? (
        <MemberGroup title={t`Results`} empty={!list.isLoading && list.members.length === 0}>
          {list.members.map(rowOf)}
        </MemberGroup>
      ) : (
        <>
          <MemberGroup
            title={i18n._(
              msg({ message: `Staff · ${ph({ staffCount: i18n.number(staffCount) })}` }),
            )}
          >
            {staff.map(rowOf)}
          </MemberGroup>
          <MemberGroup
            title={i18n._(
              msg({ message: `Members · ${ph({ memberCount: i18n.number(memberCount) })}` }),
            )}
            empty={!list.isLoading && members.length === 0}
          >
            {members.map(rowOf)}
          </MemberGroup>
          {bans.length > 0 && (
            <MemberGroup
              title={i18n._(
                msg({ message: `Banned · ${ph({ length: i18n.number(bans.length) })}` }),
              )}
            >
              {bans.map((ban) => (
                <BannedRow key={ban.userId} ban={ban} admin={admin} />
              ))}
            </MemberGroup>
          )}
        </>
      )}
      {list.hasMore && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-caption text-muted-foreground">
            {t`Scroll or search to see everyone.`}
          </span>
          <Button
            type="button"
            size="small"
            variant="ghost"
            data-testid="group-settings-members-more"
            onClick={list.loadMore}
          >
            {t`Show more`}
          </Button>
        </div>
      )}
      <MemberSanctionDialog
        sanction={sanction}
        actorRole={ability.role}
        privateGroup={group.visibility === "private"}
        onClose={() => setSanction(null)}
        onSubmit={(target, options) =>
          admin.moderateMember(
            target.userId,
            target.action === "mute" ? "timeout" : target.action,
            options,
          )
        }
      />
      <GroupSettingsConfirm
        open={transfer !== null}
        testId="group-settings-transfer-dialog"
        title={i18n._(
          msg({ message: `Transfer ownership to ${ph({ handle: transfer?.handle ?? "" })}?` }),
        )}
        body={i18n._(
          msg({
            message: `${ph({ handle: transfer?.handle ?? "" })} becomes the owner of ${ph({ name: group.name })}. You become an admin. Only the new owner can transfer it back.`,
          }),
        )}
        confirmLabel={t`Transfer ownership`}
        variant="destructive"
        pending={transferring}
        onOpenChange={(next) => !next && setTransfer(null)}
        onConfirm={() => {
          if (transfer === null) return;
          setTransferring(true);
          void admin.transferOwner(transfer.userId).then((error) => {
            setTransferring(false);
            setTransfer(null);
            if (error === null) toast.success(t`Ownership transferred.`);
            else toast.error(t`Couldn’t transfer ownership. Try again.`);
          });
        }}
      />
    </div>
  );
}

function MemberGroup({
  title,
  empty = false,
  children,
}: {
  readonly title: string;
  readonly empty?: boolean;
  readonly children: React.ReactNode;
}) {
  const { t } = useLingui();
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-caption text-muted-foreground px-0.5">{title}</span>
      {empty ? (
        <span className="text-label text-muted-foreground px-0.5">{t`No one found.`}</span>
      ) : (
        <ul className="border-hair rounded-container divide-hair flex flex-col divide-y border">
          {children}
        </ul>
      )}
    </div>
  );
}

function MemberRow({
  member,
  selfId,
  group,
  ability,
  nowMs,
  onRole,
  onSanction,
  onUnmute,
  onTransfer,
}: {
  readonly member: GroupMemberView;
  readonly selfId: string;
  readonly group: GroupView;
  readonly ability: GroupSettingsAbilities;
  readonly nowMs: number;
  readonly onRole: (member: GroupMemberView, action: GroupMemberRoleAction) => void;
  readonly onSanction: (sanction: MemberSanction) => void;
  readonly onUnmute: (member: GroupMemberView, handle: string) => void;
  readonly onTransfer: (target: { userId: string; handle: string }) => void;
}) {
  const { t, i18n } = useLingui();
  const navigate = useNavigate();
  const { locale } = useParams({ from: "/$locale" });
  const peer = useDmPeer(member.userId);
  const roleLabelOf = useRoleLabel();
  // 普通成员不挂角色标签（只有 Owner / Admin / Moderator 才有）。
  const roleLabel = member.role === "member" ? null : roleLabelOf(member.role);
  const username = peer.user?.username ?? member.username ?? null;
  const handle = username === null ? peer.name : `@${username}`;
  const isSelf = member.userId === selfId;
  const mutedSeconds = groupSecondsUntil(member.timedOutUntil, nowMs);
  const joined = dayLabel(i18n, member.joinedAt);
  const actions = groupMemberActionsOf({
    actorRole: ability.role,
    origin: group.origin,
    targetRole: member.role,
    isSelf,
    targetMuted: mutedSeconds !== null,
  });
  const roleItemLabel = (action: GroupMemberRoleAction) =>
    action === "make-moderator"
      ? t`Make moderator`
      : action === "remove-moderator"
        ? t`Remove moderator`
        : action === "make-admin"
          ? t`Make admin`
          : action === "remove-admin"
            ? t`Remove admin`
            : t`Transfer ownership…`;
  return (
    <li
      className="flex items-center gap-2.5 py-2 pr-2.5 pl-3"
      data-testid={`group-settings-member-${member.userId}`}
    >
      <PeerAvatar avatar={peer.user?.avatar} className="size-8" />
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="text-body flex min-w-0 items-center gap-1.5">
          <span className="truncate font-medium">{peer.name || handle}</span>
          {roleLabel !== null && (
            <span className="text-caption bg-fill-2 text-muted-foreground shrink-0 rounded-full px-1.5 font-medium">
              {roleLabel}
            </span>
          )}
          {isSelf && <span className="text-caption text-muted-foreground shrink-0">{t`You`}</span>}
        </span>
        <span className="text-label text-muted-foreground truncate">
          {joined === null
            ? handle
            : i18n._(msg({ message: `${ph({ handle })} · Joined ${ph({ joined })}` }))}
        </span>
      </span>
      {mutedSeconds !== null && (
        <span className="text-label text-warning shrink-0">
          {i18n._(
            msg({
              message: `Muted · ${ph({ mutedSeconds: formatGroupRetryCountdown(mutedSeconds) })} left`,
            }),
          )}
        </span>
      )}
      {actions !== null && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              size="small"
              iconOnly
              variant="ghost"
              aria-label={i18n._(msg({ message: `Actions for ${ph({ handle })}` }))}
              data-testid={`group-settings-member-menu-${member.userId}`}
              className="text-muted-foreground"
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-[236px]">
            <DropdownMenuItem
              onSelect={() =>
                void navigate({
                  to: "/$locale/users/$userId",
                  params: { locale, userId: member.userId },
                })
              }
            >
              {t`View profile`}
            </DropdownMenuItem>
            {actions.roles.length > 0 && <DropdownMenuSeparator />}
            {actions.roles.map((action) => (
              <DropdownMenuItem
                key={action}
                data-testid={`group-settings-member-${action}`}
                onSelect={() =>
                  action === "transfer"
                    ? onTransfer({ userId: member.userId, handle })
                    : onRole(member, action)
                }
              >
                {roleItemLabel(action)}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            {actions.moderation.map((action) => (
              <DropdownMenuItem
                key={action}
                variant={action === "mute" || action === "unmute" ? "default" : "destructive"}
                data-testid={`group-settings-member-${action}`}
                onSelect={() =>
                  action === "unmute"
                    ? onUnmute(member, handle)
                    : onSanction({ action, userId: member.userId, handle, reason: "spam" })
                }
              >
                {action === "mute"
                  ? t`Mute…`
                  : action === "unmute"
                    ? t`Unmute`
                    : action === "kick"
                      ? t`Remove from group…`
                      : t`Ban…`}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  );
}

function BannedRow({ ban, admin }: { readonly ban: GroupBanView; readonly admin: GroupAdmin }) {
  const { t, i18n } = useLingui();
  const peer = useDmPeer(ban.userId);
  const reasonLabel = useReasonLabel();
  const [pending, setPending] = useState(false);
  const handle = peer.user?.username ? `@${peer.user.username}` : peer.name;
  const day = dayLabel(i18n, ban.bannedAt);
  const sub = [
    handle,
    day === null ? null : i18n._(msg({ message: `Banned ${ph({ day })}` })),
    ban.reason ? reasonLabel(ban.reason) : null,
  ]
    .filter((part) => part !== null && part !== "")
    .join(" · ");
  return (
    <li
      className="flex items-center gap-2.5 py-2 pr-2.5 pl-3"
      data-testid={`group-settings-banned-${ban.userId}`}
    >
      <PeerAvatar avatar={peer.user?.avatar} className="size-8" />
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="text-body truncate font-medium">{peer.name || handle}</span>
        <span className="text-label text-muted-foreground truncate">{sub}</span>
      </span>
      <Button
        type="button"
        size="small"
        variant="outline"
        loading={pending}
        data-testid={`group-settings-unban-${ban.userId}`}
        onClick={() => {
          setPending(true);
          void admin.moderateMember(ban.userId, "unban", { reason: "other" }).then((error) => {
            setPending(false);
            if (error === null)
              toast.success(i18n._(msg({ message: `${ph({ handle })} was unbanned.` })));
            else toast.error(t`Couldn’t unban. Try again.`);
          });
        }}
      >
        {t`Unban`}
      </Button>
    </li>
  );
}
