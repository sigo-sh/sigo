// 交易页市场区的 Chat 页签（ADR-0284 §1 §3 §7，SIGLA-2299；照稿 `web-market-chat`，SIGLA-2319）：市场群嵌入预览。
// 响应与身份无关（与未登录访客同一份，边缘缓存 5 秒）；成员态由本人收件箱里的群条目合成——
// 已加入主按钮是「Open」并带 @ 数，未加入是「Join」，归档只读只给「Open」。虚群只画一行邀请 + 一行说明。
// 只在页签被选中时拉取（每 10 秒；页面隐藏时 React Query 的 focusManager 自动停）。
import { useState, type JSX } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { Ban, ChevronRight, Image } from "lucide-react";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useDmInbox,
  useDmSession,
  useMarketGroup,
  useMyBlockedIds,
  type GroupRole,
  type MarketGroupPreviewRow,
} from "@sigla/social";
import {
  marketGroupAvatarOf,
  marketGroupMembershipOf,
  marketGroupPreviewRowsOf,
} from "@sigla/social/shell";
import { Button } from "@sigla/uikit/ui/button";
import { toast } from "@sigla/uikit/ui/sonner";

import { SidebarGroupAvatar } from "@/layout/sidebar/SidebarGroupAvatar";
import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";
import { useMinuteNow, useShortAge } from "@/platform/social/shortAge";
import { useDmPeer } from "@/platform/social/useDmPeer";

const ROLE_LABEL: Partial<Record<GroupRole, string>> = {
  owner: "Owner",
  admin: "Admin",
  moderator: "Moderator",
};

const CHIP_CLASS =
  "text-caption bg-fill-2 text-muted-foreground shrink-0 rounded-full px-1.5 font-medium";

function PreviewMessageRow({
  row,
  time,
  revealed,
  onReveal,
}: {
  readonly row: MarketGroupPreviewRow;
  readonly time: string;
  readonly revealed: boolean;
  readonly onReveal: () => void;
}): JSX.Element {
  const peer = useDmPeer(row.senderId);
  const role = row.role === null ? null : (ROLE_LABEL[row.role] ?? null);
  if (row.blocked && !revealed) {
    return (
      <div
        data-testid="market-chat-blocked"
        className="bg-fill-2 rounded-control my-1 flex items-center gap-2 py-0.5 pr-0.5 pl-2.5"
      >
        <Ban className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
        <span className="text-caption text-muted-foreground flex-1">
          <Trans>Blocked user</Trans>
        </span>
        <Button type="button" size="small" variant="ghost" onClick={onReveal}>
          <Trans>Show message</Trans>
        </Button>
      </div>
    );
  }
  return (
    <div data-testid="market-chat-message" className="flex flex-col gap-0.5 py-1.5">
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="text-label text-foreground truncate font-medium">{peer.name}</span>
        {role !== null && <span className={CHIP_CLASS}>{role}</span>}
        <span className="text-caption text-muted-foreground ml-auto shrink-0">{time}</span>
      </div>
      {row.content.kind === "photo" ? (
        <span className="text-body text-muted-foreground inline-flex items-center gap-1.5">
          <Image className="size-3.5" aria-hidden />
          <Trans>Photo</Trans>
        </span>
      ) : (
        <p className="text-body text-foreground line-clamp-2 break-words">{row.content.body}</p>
      )}
    </div>
  );
}

/**
 * 市场群预览。`market = null` 表示市场还没解析出来（先画空态、不发请求）；
 * `active = false`（页签没选中）时不拉取也不轮询。
 */
export function MarketChatTab({
  market,
  active,
}: {
  readonly market: string | null;
  readonly active: boolean;
}): JSX.Element {
  const { t, i18n } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const navigate = useNavigate();
  const session = useDmSession();
  const openLogin = useOpenLoginDialog();
  const inbox = useDmInbox(session, ACTIVE_MARKET_DATA_DEMAND);
  const blockedIds = useMyBlockedIds(session?.userId ?? null);
  const entry = useMarketGroup(market ?? "", active);
  const group = entry.group;
  const groupId = group?.groupId ?? null;
  const membership = marketGroupMembershipOf(inbox.groups, groupId);
  const nowMs = useMinuteNow();
  const shortAge = useShortAge();
  // 点开的屏蔽消息按「市场 + 序号」记：切市场后别把另一个群同序号的消息一并点开。
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(() => new Set());

  const openGroup = (id: string): void => {
    void navigate({ to: "/$locale/groups/$groupId", params: { locale, groupId: id } });
  };

  const join = (): void => {
    if (session === null) {
      openLogin();
      return;
    }
    void entry.join().then((result) => {
      if ("groupId" in result) {
        openGroup(result.groupId);
        return;
      }
      if (result.error === "USERNAME_REQUIRED")
        toast.error(t`Set a username before joining groups.`);
      else if (result.error === "BANNED") toast.error(t`You’re banned from this group.`);
      else if (result.error === "GROUP_ARCHIVED")
        toast.error(t`This group is archived and can’t be joined.`);
      else toast.error(t`Couldn’t join this group. Try again.`);
    });
  };

  if (market === null || entry.status === "loading") {
    return (
      <div data-testid="market-chat-loading" className="flex flex-col gap-2 p-3">
        <div className="bg-fill-3 rounded-control h-4 w-1/3" />
        <div className="bg-fill-3 rounded-control h-3 w-full" />
        <div className="bg-fill-3 rounded-control h-3 w-2/3" />
      </div>
    );
  }

  if (entry.status === "error") {
    return (
      <div data-testid="market-chat-error" className="flex flex-col items-start gap-2 p-3">
        <p className="text-body text-muted-foreground">
          <Trans>Couldn’t load this market’s chat.</Trans>
        </p>
        <Button type="button" size="small" variant="outline" onClick={entry.reload}>
          <Trans>Try again</Trans>
        </Button>
      </div>
    );
  }

  if (group === null || group.state === "none") {
    return (
      <p data-testid="market-chat-none" className="text-body text-muted-foreground p-3">
        <Trans>This market doesn’t have a group.</Trans>
      </p>
    );
  }

  const name = group.name ?? "";
  const avatar = marketGroupAvatarOf(market, name, group.official);
  const joinLabel = session === null ? t`Log in to join` : t`Join`;

  if (group.state === "virtual") {
    return (
      <div data-testid="market-chat-virtual" className="flex flex-col gap-2 p-3">
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 flex">
            <SidebarGroupAvatar view={avatar} size={24} ringClassName="ring-card" />
          </span>
          <p className="text-label line-clamp-3 min-w-0 flex-1 break-words">
            <Trans>
              <span className="text-foreground font-medium">{name}</span>
              <span className="text-muted-foreground"> group · No one yet</span>
            </Trans>
          </p>
          <Button
            type="button"
            size="small"
            variant="primary"
            className="shrink-0"
            data-testid="market-chat-join"
            loading={entry.joining}
            onClick={join}
          >
            {joinLabel}
          </Button>
        </div>
        <p className="text-caption text-muted-foreground pl-[34px] text-pretty">
          {market.startsWith("outcome:")
            ? t`Be the first to join. This market’s traders on Sigla will talk here.`
            : i18n._(
                msg({
                  message: `Be the first to join. ${ph({ name })} traders on Sigla will talk here.`,
                }),
              )}
        </p>
      </div>
    );
  }

  const archived = group.state === "archived";
  const rows = marketGroupPreviewRowsOf(group.messages, blockedIds);
  const mentions = membership.joined ? membership.mentionCount : 0;
  const openButton = (
    <Button
      type="button"
      size="small"
      variant="outline"
      className={archived ? "shrink-0" : "w-full"}
      data-testid="market-chat-open"
      onClick={() => openGroup(groupId ?? "")}
    >
      <Trans context="open-action">Open</Trans>
      {mentions > 0 && (
        <span
          data-testid="market-chat-mentions"
          aria-label={i18n._(msg({ message: `${ph({ count: mentions })} mentions` }))}
          className="bg-info text-on-fill text-caption ml-1.5 rounded-full px-1.5 font-semibold"
        >
          {`@${mentions}`}
        </span>
      )}
    </Button>
  );

  return (
    <div data-testid="market-chat" className="flex h-full min-h-0 flex-col">
      {/* 群头：整行可点进群页（访客只读），成员数 · 在线数（归档不显示在线）。 */}
      <Link
        to="/$locale/groups/$groupId"
        params={{ locale, groupId: groupId ?? "" }}
        data-testid="market-chat-header"
        aria-label={i18n._(msg({ message: `Open ${ph({ name })} group` }))}
        className="hover:bg-fill text-foreground flex w-full items-center gap-2.5 px-3 pt-3 pb-2 text-left"
      >
        <SidebarGroupAvatar view={avatar} size={28} badgeSize={12} ringClassName="ring-card" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="text-label truncate font-semibold">{name}</span>
            {archived && (
              <span className={CHIP_CLASS}>
                <Trans>Archived</Trans>
              </span>
            )}
          </span>
          <span className="text-caption text-muted-foreground flex items-center gap-1.5 whitespace-nowrap">
            <span>
              <Plural value={group.memberCount} one="# member" other="# members" />
            </span>
            {!archived && (
              <>
                <span aria-hidden>·</span>
                <span data-testid="market-chat-online" className="inline-flex items-center gap-1">
                  <span className="bg-long size-1.5 rounded-full" aria-hidden />
                  {i18n._(msg({ message: `${ph({ count: group.onlineCount ?? 0 })} online` }))}
                </span>
              </>
            )}
          </span>
        </span>
        <ChevronRight className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
      </Link>
      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-3 pb-2">
        {rows.length === 0 ? (
          <p className="text-body text-muted-foreground py-3">
            <Trans>No messages yet.</Trans>
          </p>
        ) : (
          rows.map((row) => (
            <PreviewMessageRow
              key={row.seq}
              row={row}
              time={shortAge(row.at, nowMs)}
              revealed={revealed.has(`${market}#${row.seq}`)}
              onReveal={() =>
                setRevealed((previous) => new Set(previous).add(`${market}#${row.seq}`))
              }
            />
          ))
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2 px-3 pt-2.5 pb-3 shadow-[0_-1px_0_0_var(--border)]">
        {archived ? (
          <>
            <span className="text-caption text-muted-foreground min-w-0 flex-1">
              <Trans>This group is archived and read-only.</Trans>
            </span>
            {openButton}
          </>
        ) : membership.joined ? (
          openButton
        ) : (
          <Button
            type="button"
            size="small"
            variant="primary"
            className="w-full"
            data-testid="market-chat-join"
            loading={entry.joining}
            onClick={join}
          >
            {joinLabel}
          </Button>
        )}
      </div>
    </div>
  );
}
