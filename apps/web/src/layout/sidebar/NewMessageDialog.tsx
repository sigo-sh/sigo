/**
 * 「新建私信」用户选择器（ADR-0252 §10，SIGLA-2140）：空查询先给最近联系与我关注的人，输入后复用人搜索。
 * 选中即进私信页（进入时 open 幂等 get-or-create）。与 ⌘K 的「Message @x」共用同一套找人搜索。
 */
import { useState } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";
import { Search } from "lucide-react";

import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@sigla/uikit/ui/dialog";
import { Input } from "@sigla/uikit/ui/input";
import {
  useOwnFollowing,
  useTraderSearch,
  type PublicUser,
  type TraderSearchUser,
} from "@sigla/users";

import { PublicUserAvatar } from "@/account";
import { useDmPeer } from "@/platform/social/useDmPeer";
import { publicUserSource } from "@/platform/users/publicUserSource";

export function NewMessageDialog({
  open,
  onOpenChange,
  recentPeerIds,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly recentPeerIds: readonly string[];
}) {
  const { t } = useLingui();
  const navigate = useNavigate();
  const { locale } = useParams({ from: "/$locale" });
  const [query, setQuery] = useState("");
  const source = publicUserSource();
  const trimmed = query.trim();
  const searching = trimmed.length >= 2;
  const search = useTraderSearch(source, trimmed, searching);
  // 弹窗常驻挂载：只在打开且未在搜索时查关注列表。
  const following = useOwnFollowing(source, open && !searching);

  const close = () => {
    setQuery("");
    onOpenChange(false);
  };
  const openConversation = (userId: string) => {
    close();
    void navigate({ to: "/$locale/messages/$userId", params: { locale, userId } });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setQuery("");
        onOpenChange(next);
      }}
    >
      <DialogContent size="sm" className="gap-0 p-0">
        <DialogTitle className="text-title px-4 pt-4">{t`New message`}</DialogTitle>
        <DialogDescription className="sr-only">{t`Search for someone to message`}</DialogDescription>
        <div className="p-4 pb-2">
          <div className="relative">
            <Search
              className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
              aria-hidden="true"
            />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t`Search people`}
              aria-label={t`Search people`}
              className="pl-9"
              data-testid="new-message-search"
            />
          </div>
        </div>
        <div className="max-h-[360px] overflow-y-auto px-2 pb-3" data-testid="new-message-list">
          {searching ? (
            search.rows.length === 0 ? (
              <p className="text-muted-foreground text-body px-2 py-3">
                {search.isFetching ? t`Searching…` : t`No results`}
              </p>
            ) : (
              search.rows.map((row) => {
                const user = row.user;
                return user === null ? null : (
                  <SearchUserRow
                    key={user.userId}
                    user={user}
                    onSelect={() => openConversation(user.userId)}
                  />
                );
              })
            )
          ) : (
            <>
              {recentPeerIds.length > 0 ? (
                <>
                  <SectionLabel>{t({ message: "Recent", context: "recent-chats" })}</SectionLabel>
                  {recentPeerIds.map((peerId) => (
                    <RecentPeerRow
                      key={peerId}
                      peerId={peerId}
                      onSelect={() => openConversation(peerId)}
                    />
                  ))}
                </>
              ) : null}
              <SectionLabel>{t`Following`}</SectionLabel>
              {(following.data?.items ?? []).length === 0 ? (
                <p className="text-muted-foreground text-body px-2 py-3">
                  <Trans>You’re not following anyone yet. Search for a trader to message.</Trans>
                </p>
              ) : (
                (following.data?.items ?? []).map((item) => (
                  <FollowingRow
                    key={item.user.userId}
                    user={item.user}
                    onSelect={() => openConversation(item.user.userId)}
                  />
                ))
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function SectionLabel({ children }: { readonly children: string }) {
  return <p className="text-muted-foreground text-label px-2 pt-2 pb-1">{children}</p>;
}

function Row({
  userId,
  title,
  subtitle,
  avatar,
  onSelect,
}: {
  readonly userId: string;
  readonly title: string;
  readonly subtitle: string;
  readonly avatar: PublicUser["avatar"];
  readonly onSelect: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      data-testid={`new-message-row-${userId}`}
      onClick={onSelect}
      className="rounded-control h-auto w-full items-center justify-start gap-3 px-2 py-2 text-left font-normal"
    >
      <PublicUserAvatar avatar={avatar} className="size-8 shrink-0" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-body truncate font-medium">{title}</span>
        {title !== subtitle && (
          <span className="text-muted-foreground text-label truncate">{subtitle}</span>
        )}
      </span>
    </Button>
  );
}

function FollowingRow({
  user,
  onSelect,
}: {
  readonly user: PublicUser;
  readonly onSelect: () => void;
}) {
  return (
    <Row
      userId={user.userId}
      title={user.displayName ?? `@${user.username}`}
      subtitle={`@${user.username}`}
      avatar={user.avatar}
      onSelect={onSelect}
    />
  );
}

function SearchUserRow({
  user,
  onSelect,
}: {
  readonly user: TraderSearchUser;
  readonly onSelect: () => void;
}) {
  return (
    <Row
      userId={user.userId}
      title={user.displayName ?? `@${user.username}`}
      subtitle={`@${user.username}`}
      avatar={user.avatar}
      onSelect={onSelect}
    />
  );
}

function RecentPeerRow({
  peerId,
  onSelect,
}: {
  readonly peerId: string;
  readonly onSelect: () => void;
}) {
  const peer = useDmPeer(peerId);
  if (peer.user === undefined) return null;
  return (
    <Row
      userId={peerId}
      title={peer.user.displayName ?? `@${peer.user.username}`}
      subtitle={`@${peer.user.username}`}
      avatar={peer.user.avatar}
      onSelect={onSelect}
    />
  );
}
