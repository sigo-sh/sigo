// 分享到私信的会话选择器（SIGLA-2145，web）。挂在 AppRoot；任何「发送到私信」入口只调
// `shareDmCard()`，选择器从收件箱取最近会话。选中即入队并跳进会话，私信页就绪后发出。
import { useMemo } from "react";
import { Trans, useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useDmCardShareState,
  useDmInbox,
  useDmSession,
  type GroupInboxEntryView,
  type InboxEntryView,
} from "@sigla/social";
import { closeDmCardShare, queueDmCardForGroup, queueDmCardForPeer } from "@sigla/social/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@sigla/uikit/ui/dialog";

import { PublicUserAvatar } from "@/account";
import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";

import { useDmPeer } from "./useDmPeer";

export function DmShareDialog() {
  const { t } = useLingui();
  const navigate = useNavigate();
  // 挂在 AppRoot、路由树之上：未知路径（`/$` / `/users_/$` 重定向）那一帧没有 `/$locale` match，严格取会抛错把整页打进
  // error boundary，故非严格读；分享入口都在 locale 页里，跳转前判空只是兜底。
  const { locale } = useParams({ strict: false });
  const { selecting } = useDmCardShareState();
  const openLogin = useOpenLoginDialog();
  const session = useDmSession();
  const inbox = useDmInbox(session, ACTIVE_MARKET_DATA_DEMAND);
  // 只列已接受的会话：消息请求里发不了卡片（服务端 REQUEST_PENDING），也不该在列表里骗人。
  const conversations = useMemo(
    () => inbox.entries.filter((entry) => entry.folder === "primary" && entry.peerId !== null),
    [inbox.entries],
  );

  const choose = (entry: InboxEntryView) => {
    if (selecting === null || entry.peerId === null || locale === undefined) return;
    queueDmCardForPeer(entry.peerId, selecting);
    void navigate({
      to: "/$locale/messages/$userId",
      params: { locale, userId: entry.peerId },
    });
  };
  const chooseGroup = (entry: GroupInboxEntryView) => {
    if (selecting === null || locale === undefined) return;
    queueDmCardForGroup(entry.groupId, selecting);
    void navigate({
      to: "/$locale/groups/$groupId",
      params: { locale, groupId: entry.groupId },
    });
  };

  return (
    <Dialog open={selecting !== null} onOpenChange={(open) => !open && closeDmCardShare()}>
      <DialogContent size="sm" className="gap-0 p-0">
        <DialogTitle className="text-title px-4 pt-4">
          <Trans>Send in a message</Trans>
        </DialogTitle>
        <DialogDescription className="text-muted-foreground text-body px-4 pt-1 pb-3">
          <Trans>Pick a conversation. The card is a snapshot of what you shared.</Trans>
        </DialogDescription>
        <div className="max-h-[420px] overflow-y-auto px-2 pb-3" data-testid="dm-share-list">
          {session === null ? (
            <div className="flex flex-col items-center gap-3 py-6">
              <p className="text-muted-foreground text-body">{t`Log in to send messages.`}</p>
              <Button
                type="button"
                size="small"
                variant="primary"
                onClick={() => {
                  closeDmCardShare();
                  openLogin();
                }}
              >
                {t`Log in`}
              </Button>
            </div>
          ) : conversations.length === 0 ? (
            <p className="text-muted-foreground text-body px-2 py-6 text-center">
              {inbox.available && !inbox.synced
                ? t`Loading conversations…`
                : t`Start a conversation first, then share.`}
            </p>
          ) : (
            conversations.map((entry) => (
              <ShareRow key={entry.conversationId} entry={entry} onSelect={() => choose(entry)} />
            ))
          )}
          {session !== null && inbox.groups.length > 0 && (
            <>
              <p className="text-label text-muted-foreground px-2 pt-2 pb-1">
                <Trans>Groups</Trans>
              </p>
              <div data-testid="dm-share-groups">
                {inbox.groups.map((entry) => (
                  <ShareGroupRow
                    key={entry.groupId}
                    entry={entry}
                    onSelect={() => chooseGroup(entry)}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ShareGroupRow({
  entry,
  onSelect,
}: {
  readonly entry: GroupInboxEntryView;
  readonly onSelect: () => void;
}) {
  return (
    // eslint-disable-next-line no-restricted-syntax -- 整行是点击区（头像 + 名称，py-2.5）。Button 任一档都是固定高度单行，套上会改会话行高
    <button
      type="button"
      data-testid={`dm-share-group-${entry.groupId}`}
      aria-label={entry.name}
      onClick={onSelect}
      className={cn(
        "hover:bg-fill rounded-control flex w-full items-center gap-3 px-2 py-2.5 text-left",
      )}
    >
      <span className="bg-fill-2 rounded-control text-caption flex size-9 shrink-0 items-center justify-center">
        {"#"}
      </span>
      <span className="text-body min-w-0 flex-1 truncate font-medium">{entry.name}</span>
    </button>
  );
}

function ShareRow({
  entry,
  onSelect,
}: {
  readonly entry: InboxEntryView;
  readonly onSelect: () => void;
}) {
  const peer = useDmPeer(entry.peerId ?? "");
  return (
    // eslint-disable-next-line no-restricted-syntax -- 整行是点击区（头像 + 名称，py-2.5）。Button 任一档都是固定高度单行，套上会改会话行高
    <button
      type="button"
      data-testid={`dm-share-row-${entry.conversationId}`}
      aria-label={peer.name}
      onClick={onSelect}
      className={cn(
        "hover:bg-fill rounded-control flex w-full items-center gap-3 px-2 py-2.5 text-left",
      )}
    >
      {peer.user === undefined ? (
        <span className="bg-fill-2 size-9 shrink-0 rounded-full" aria-hidden="true" />
      ) : (
        <PublicUserAvatar avatar={peer.user.avatar} className="size-9 shrink-0" />
      )}
      <span className="min-w-0 flex-1">
        <span className="text-body block truncate font-medium">{peer.name}</span>
        {peer.user !== undefined && (
          <span className="text-label text-muted-foreground block truncate">
            {`@${peer.user.username}`}
          </span>
        )}
      </span>
    </button>
  );
}
