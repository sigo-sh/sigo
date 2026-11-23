// 私信页（ADR-0252 §10，SIGLA-2134）：open（幂等）后拿会话，线程与输入栏按 `web-dm` artboard 还原
//（SIGLA-2149：时间分隔、请求横幅、消息菜单、撤回确认、页头会话菜单、外链中转）。
import { useRef, useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { Link, useNavigate, useParams } from "@tanstack/react-router";

import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useDirectConversation,
  useDmInbox,
  useDmSession,
  useInboxEntryMuted,
  type ReportReason,
} from "@sigla/social";
import { Button } from "@sigla/uikit/ui/button";
import { toast } from "@sigla/uikit/ui/sonner";
import { useUserBlock } from "@sigla/users";

import { PublicUserAvatar } from "@/account";
import { ConversationTemplate } from "@/layout/templates/ConversationTemplate";
import { useOpenLoginDialog } from "@/platform/auth/loginDialogStore";
import { ThreadSkeleton } from "@/platform/chat/ThreadSkeleton";
import { useDmPeer } from "@/platform/social/useDmPeer";
import { useDmRequestReputation } from "@/platform/social/useDmRequestReputation";

import { DmConfirmDialog } from "./DmConfirmDialog";
import { DmConversationMenu } from "./DmConversationMenu";
import { DmReportDialog, type DmReportMode } from "./DmReportDialog";
import { DmTermsGate } from "./DmTermsGate";
import { DmThread } from "./DmThread";

const COLUMN = "mx-auto w-full max-w-[720px]";

export function DirectMessagePage() {
  const { t } = useLingui();
  const { userId: peerId } = useParams({ from: "/$locale/messages_/$userId" });
  const session = useDmSession();
  const openLogin = useOpenLoginDialog();
  const peer = useDmPeer(peerId);

  if (session === null)
    return (
      <ConversationTemplate data-testid="dm-page" title={t`Messages`}>
        <GatePanel testId="dm-signed-out" message={t`Log in to send messages.`}>
          <Button type="button" size="small" variant="primary" onClick={() => openLogin()}>
            {t`Log in`}
          </Button>
        </GatePanel>
      </ConversationTemplate>
    );

  return <SignedInDirectMessage session={session} peerId={peerId} peer={peer} />;
}

function SignedInDirectMessage({
  session,
  peerId,
  peer,
}: {
  session: { readonly userId: string; readonly apiOrigin: string | null };
  peerId: string;
  peer: ReturnType<typeof useDmPeer>;
}) {
  const { t, i18n } = useLingui();
  const navigate = useNavigate();
  const { locale } = useParams({ from: "/$locale" });
  const dm = useDirectConversation({ userId: session.userId }, peerId, ACTIVE_MARKET_DATA_DEMAND);
  const inbox = useDmInbox({ userId: session.userId }, ACTIVE_MARKET_DATA_DEMAND);
  const entry = inbox.entries.find((candidate) => candidate.conversationId === dm.conversationId);
  const muted = useInboxEntryMuted(entry ?? { mutedUntil: null });
  const block = useUserBlock(session.apiOrigin, peerId, true);
  const reputation = useDmRequestReputation(peerId, dm.request.incoming);
  const [confirm, setConfirm] = useState<"clear" | "block" | null>(null);
  const [reportMode, setReportMode] = useState<DmReportMode | null>(null);
  // 举报目标只在提交时读、不进渲染：放 ref，避免多一次重渲。
  const reportTarget = useRef<string | null>(null);
  const [pending, setPending] = useState(false);
  const conversationId = dm.conversationId;
  const handle = peer.user?.username === undefined ? peer.name : `@${peer.user.username}`;
  const requestSignal =
    inbox.entries.find((candidate) => candidate.conversationId === conversationId)?.requestSignal ??
    null;
  const reportError = t`Couldn’t update this conversation. Please try again.`;

  const backToList = () => void navigate({ to: "/$locale/bot", params: { locale } });
  const updateInbox = (action: Promise<void>) => {
    void action.catch(() => toast.error(reportError));
  };
  const clearHistory = () => {
    if (conversationId === null) return;
    setPending(true);
    void inbox
      .clearHistory(conversationId)
      .then(() => {
        setConfirm(null);
        backToList();
      })
      .catch(() => toast.error(reportError))
      .finally(() => setPending(false));
  };
  const blockPeer = () => {
    setPending(true);
    void block
      .block()
      .then(() => {
        setConfirm(null);
        backToList();
      })
      .catch(() => toast.error(reportError))
      .finally(() => setPending(false));
  };
  const blockAndReport = async (reason: ReportReason) => {
    const firstRequest = dm.thread.items.find(
      (item) => item.author.id !== session.userId && item.seq !== null,
    );
    setPending(true);
    // 举报失败不挡屏蔽：这是「Block and report」，屏蔽是主意图。
    if (firstRequest !== undefined) await dm.reportMessage(firstRequest.id, reason);
    const blocked = await block.block().then(
      () => true,
      () => false,
    );
    const deleted = await dm.respondToRequest("delete");
    setPending(false);
    if (!blocked || !deleted) return false;
    backToList();
    return true;
  };

  const title = dm.readOnly ? t`Deactivated user` : peer.name;
  const headerActions =
    dm.readOnly || dm.status !== "ready" ? null : (
      <DmConversationMenu
        handle={handle}
        muted={muted}
        onViewProfile={() =>
          void navigate({ to: "/$locale/users/$userId", params: { locale, userId: peerId } })
        }
        onMute={(duration) => {
          if (conversationId === null) return;
          updateInbox(inbox.mute(conversationId, duration));
        }}
        onClearHistory={() => setConfirm("clear")}
        onBlock={() => setConfirm("block")}
        onReport={() => setReportMode("user")}
      />
    );

  return (
    <ConversationTemplate
      data-testid="dm-page"
      // 对方注销后资料被 users 隐藏：只靠 open 的 readOnly 区分「已注销」与「资料没加载出来」(SIGLA-2141)。
      title={
        <span data-testid="dm-title" className="inline-flex items-center gap-1.5">
          {title}
          {!dm.readOnly && peer.user?.badge === "official" && (
            <span
              data-testid="dm-official-badge"
              className="bg-fill-2 text-caption text-muted-foreground inline-flex items-center rounded-full px-1.5 py-0.5 font-medium"
            >
              {t`Official`}
            </span>
          )}
        </span>
      }
      leading={
        peer.user ? <PublicUserAvatar avatar={peer.user.avatar} className="size-[26px]" /> : null
      }
      actions={headerActions}
    >
      {dm.status === "opening" ? (
        <>
          <ThreadSkeleton column={COLUMN} compact={false} />
          <div className="flex-1" />
        </>
      ) : dm.status === "terms-required" ? (
        <DmTermsGate onAccept={dm.acceptTerms} />
      ) : dm.status === "request-blocked" ? (
        <GatePanel
          testId="dm-request-blocked"
          message={
            dm.blockedReason === "quota"
              ? t`You’ve used today’s message requests. Try again tomorrow.`
              : t`You can message people once your username is 24 hours old or you’ve traded on Hyperliquid.`
          }
        >
          <BackToProfile userId={peerId} />
        </GatePanel>
      ) : dm.status === "unavailable" ? (
        <GatePanel testId="dm-unavailable" message={t`You can’t message this user.`}>
          <BackToProfile userId={peerId} />
        </GatePanel>
      ) : dm.status === "error" ? (
        <GatePanel
          testId="dm-error"
          message={t`Couldn’t open this conversation. Check your connection and try again.`}
        >
          <Button type="button" size="small" variant="outline" onClick={dm.reload}>
            {t`Try again`}
          </Button>
        </GatePanel>
      ) : (
        <DmThread
          key={`${session.userId}:${peerId}`}
          selfId={session.userId}
          apiOrigin={session.apiOrigin}
          peerId={peerId}
          peerName={peer.name}
          dm={dm}
          requestSignal={requestSignal}
          reputation={reputation}
          onBlockAndReport={() => setReportMode("block-request")}
          onReportMessage={(messageId) => {
            reportTarget.current = messageId;
            setReportMode("message");
          }}
        />
      )}
      <DmConfirmDialog
        open={confirm === "clear"}
        title={t`Clear chat history?`}
        description={i18n._(
          msg({
            message: `This clears the conversation for you only. ${ph({ peerName: peer.name })} keeps their history.`,
          }),
        )}
        confirmLabel={t`Clear history`}
        testId="dm-clear"
        pending={pending}
        onOpenChange={(open) => !open && setConfirm(null)}
        onConfirm={clearHistory}
      />
      <DmConfirmDialog
        open={confirm === "block"}
        title={i18n._(msg({ message: `Block ${ph({ handle })}?` }))}
        description={i18n._(
          msg({
            message: `${ph({ peerName: peer.name })} won’t be able to message or follow you, and any follow between you is removed. You can unblock from their profile.`,
          }),
        )}
        confirmLabel={t`Block`}
        testId="dm-block"
        pending={pending}
        onOpenChange={(open) => !open && setConfirm(null)}
        onConfirm={blockPeer}
      />
      <DmReportDialog
        key={reportMode ?? "closed"}
        open={reportMode !== null}
        mode={reportMode ?? "message"}
        targetName={reportMode === "user" ? (peer.user?.username ?? peer.name) : peer.name}
        onClose={() => {
          setReportMode(null);
          reportTarget.current = null;
        }}
        onReport={(reason) => {
          if (reportMode === "block-request") return blockAndReport(reason);
          if (reportMode === "user") return dm.reportUser(reason);
          const target = reportTarget.current;
          if (target === null) return Promise.resolve(false);
          return dm.reportMessage(target, reason);
        }}
      />
    </ConversationTemplate>
  );
}

function BackToProfile({ userId }: { userId: string }) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  return (
    <Button asChild variant="outline" size="small">
      <Link to="/$locale/users/$userId" params={{ locale, userId }}>
        {t`Back to profile`}
      </Link>
    </Button>
  );
}

function GatePanel({
  testId,
  message,
  children,
}: {
  testId: string;
  message: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      data-testid={testId}
      className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center"
    >
      <p className="text-body text-muted-foreground max-w-[420px]">{message}</p>
      {children}
    </div>
  );
}
