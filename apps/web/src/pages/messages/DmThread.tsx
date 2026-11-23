// 私信线程（SIGLA-2149；SIG-243 起走统一聊天界面，ADR-0365）：时间分隔 + 未读分界的消息流、贴底输入栏、消息请求横幅与安全条。
// 消息只认 `@sigla/chat-kernel` 的统一视图（`dm.thread`），由 `@sigla/widgets/chat` 渲染；可做的操作由 social 的 `actionsOf` 算。
// 私信专属的块经插槽注入：分享卡（`CardSlot`）、图片、Seen / 已作为请求发送、密钥拦截、撤回确认。外链经中转页（SIGLA-2146）。
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";
import { ShieldAlert } from "lucide-react";

import {
  chatTextOf,
  chatTimeMarksOf,
  EMPTY_COMPOSER_DOC,
  plainTextOf,
  type ChatAction,
  type ChatMessageView,
  type ChatTimeMark,
  type ComposerDoc,
  type ComposerTrigger,
  type Entity,
} from "@sigla/chat-kernel";
import type { DirectConversation, DmRequestAction, DmRequestSpamSignal } from "@sigla/social";
import { scanDmSecret } from "@sigla/social/shell";
import { cn } from "@sigla/uikit";
import { useUserFollowing } from "@sigla/users";
import {
  ChatCardRegistryProvider,
  ChatSurface,
  Composer,
  ComposerInput,
  DateDivider,
  ReplyPreview,
  type ComposerInputHandle,
} from "@sigla/widgets/chat";

import { ThreadList } from "@/platform/chat/ThreadList";
import { ThreadSkeleton } from "@/platform/chat/ThreadSkeleton";
import type { DmRequestReputation } from "@/platform/social/useDmRequestReputation";

import { CashtagTriggerPicker } from "./CashtagTriggerPicker";
import { SOCIAL_CARD_REGISTRY } from "./dmCardRegistry";
import { DmConfirmDialog } from "./DmConfirmDialog";
import {
  DmAttachImageButton,
  DmImageDraftNotice,
  DmPendingImages,
  useDmImageDraft,
} from "./DmImageDraft";
import { DmMessageRow } from "./DmMessageRow";
import { DmIncomingRequestBanner, DmOutgoingRequestNote } from "./DmRequestBanner";
import { useChatCashtagNavigation } from "./useChatCashtagNavigation";

const COLUMN = "mx-auto w-full max-w-[720px]";

export function DmThread({
  selfId,
  apiOrigin,
  peerId,
  peerName,
  dm,
  requestSignal,
  reputation,
  onBlockAndReport,
  onReportMessage,
}: {
  readonly selfId: string;
  readonly apiOrigin: string | null;
  readonly peerId: string;
  readonly peerName: string;
  readonly dm: DirectConversation;
  readonly requestSignal: DmRequestSpamSignal | null;
  readonly reputation: DmRequestReputation;
  readonly onBlockAndReport: () => void;
  readonly onReportMessage: (messageId: string) => void;
}) {
  const { t, i18n } = useLingui();
  const navigate = useNavigate();
  const { locale } = useParams({ from: "/$locale" });
  const cashtag = useChatCashtagNavigation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const following = useUserFollowing(apiOrigin, peerId, peerId !== "");
  const isStranger = following.query.data?.isFollowing === false;
  // 统一输入框（ADR-0365 §9，SIG-249）：正文 + entity 区间归 `@sigla/chat-kernel`。
  const [doc, setDoc] = useState<ComposerDoc>(EMPTY_COMPOSER_DOC);
  const [trigger, setTrigger] = useState<ComposerTrigger | null>(null);
  const composerRef = useRef<ComposerInputHandle>(null);
  const draft = doc.text;
  const setDraft = (text: string) =>
    setDoc(text === "" ? EMPTY_COMPOSER_DOC : { text, entities: [] });
  // 时间分隔的「今天 / 昨天」以挂载时刻为准（跨午夜不重算，会话重进即更新）。
  const [nowMs] = useState(() => Date.now());
  const draftSecret = scanDmSecret(draft);
  const [replyTo, setReplyTo] = useState<ChatMessageView | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editError, setEditError] = useState<{ id: string; code: string } | null>(null);
  const [unsendTarget, setUnsendTarget] = useState<ChatMessageView | null>(null);
  const [unsending, setUnsending] = useState(false);
  const [unsendError, setUnsendError] = useState<{ id: string; code: string } | null>(null);
  const images = useDmImageDraft(dm.uploadImage, !dm.readOnly && !dm.request.sendLocked);

  const { thread } = dm;
  const items = thread.items;
  const lastMine = items.findLast((item) => item.author.id === selfId && item.seq !== null);
  const seenLastMine =
    dm.peerRead !== null && lastMine?.seq != null && dm.peerRead.seq >= lastMine.seq;
  const timeMarks = new Map(chatTimeMarksOf(items).map((mark) => [mark.messageId, mark]));
  const respondToRequest = async (action: DmRequestAction) => {
    const ok = await dm.respondToRequest(action);
    // 删除后会话对我隐藏：离开这一页回到会话列表。
    if (ok && action === "delete") void navigate({ to: "/$locale/bot", params: { locale } });
    return ok;
  };
  const runAction = (message: ChatMessageView, action: ChatAction) => {
    if (action === "reply") setReplyTo(message);
    else if (action === "edit") {
      setEditError(null);
      setEditingId(message.id);
    } else if (action === "remove") {
      setUnsendError(null);
      setUnsendTarget(message);
    } else if (action === "report") onReportMessage(message.id);
    else if (action === "retry") thread.retry(message.id);
    else if (action === "discard") thread.discard(message.id);
  };
  const confirmUnsend = () => {
    if (unsendTarget === null) return;
    const target = unsendTarget;
    setUnsending(true);
    void thread.remove(target.id).then((error) => {
      setUnsending(false);
      if (error === null) setUnsendTarget(null);
      else setUnsendError({ id: target.id, code: error });
    });
  };
  const secretNotice = (text: string, testIds: { block: string; hint: string }) => {
    const secret = scanDmSecret(text);
    if (secret === null) return null;
    return {
      blocked: secret.severity === "block",
      node: (
        <p
          data-testid={secret.severity === "block" ? testIds.block : testIds.hint}
          className={cn(
            "text-caption",
            secret.severity === "block" ? "text-destructive" : "text-warning",
          )}
        >
          {secret.severity === "block"
            ? secret.kind === "mnemonic"
              ? t`This looks like a recovery phrase. Sigla won’t send it — never share it with anyone.`
              : t`This looks like a private key. Sigla won’t send it — never share it with anyone.`
            : t`This looks like a wallet secret. Sigla will never ask for it.`}
        </p>
      ),
    };
  };

  const openEntity = (entity: Entity) => {
    if (entity.kind === "link") {
      void navigate({ to: "/$locale/link", params: { locale }, search: { url: entity.href } });
      return;
    }
    cashtag.open(entity);
  };
  const saveEdit = (message: ChatMessageView, draft: ComposerDoc) => {
    void thread.edit(message.id, draft).then((error) => {
      // 保存回来时用户可能已改去编辑别的消息：错误按消息 id 记，只关仍在编辑的这一条。
      setEditError(error === null ? null : { id: message.id, code: error });
      if (error === null) setEditingId((current) => (current === message.id ? null : current));
    });
  };
  const renderMessage = (message: ChatMessageView) => (
    <DmMessageRow
      message={message}
      selfId={selfId}
      dm={dm}
      lastMineId={lastMine?.id}
      seenLastMine={seenLastMine}
      editing={editingId === message.id}
      editErrorCode={editError?.id === message.id ? editError.code : null}
      unsendErrorCode={unsendError?.id === message.id ? unsendError.code : null}
      onAction={(action) => runAction(message, action)}
      onReact={(emoji) => void thread.react(message.id, emoji)}
      onSaveEdit={(draft) => saveEdit(message, draft)}
      onCancelEdit={() => setEditingId(null)}
      onOpenEntity={openEntity}
      isEntityOpenable={cashtag.isOpenable}
      secretNotice={(value) =>
        secretNotice(value, {
          block: "dm-message-edit-secret",
          hint: "dm-message-edit-secret-hint",
        })
      }
    />
  );
  const sendDraft = () => {
    if (draftSecret?.severity === "block") return false;
    const sent = thread.send({
      text: doc.text,
      entities: doc.entities,
      replyToId: replyTo?.id ?? null,
      ...(images.images.length === 0 ? {} : { attachments: images.images }),
    });
    if (sent) {
      setDoc(EMPTY_COMPOSER_DOC);
      setTrigger(null);
      setReplyTo(null);
      images.clear();
    }
    return sent;
  };
  const replyExcerpt = (() => {
    if (replyTo === null) return null;
    const text = chatTextOf(replyTo);
    return text === null ? null : plainTextOf(text);
  })();

  return (
    <ChatCardRegistryProvider registry={SOCIAL_CARD_REGISTRY}>
      <ChatSurface
        scrollRef={scrollRef}
        column={COLUMN}
        testId="dm-thread"
        banner={isStranger ? <DmSafetyBar /> : null}
        footer={
          <>
            {dm.request.incoming && (
              <DmIncomingRequestBanner
                peerName={peerName}
                reputation={reputation}
                spamSignal={requestSignal}
                sharedGroup={dm.request.sharedGroup}
                onRespond={respondToRequest}
                onBlockAndReport={onBlockAndReport}
              />
            )}
            {dm.readOnly ? (
              <p
                data-testid="dm-read-only"
                className="text-caption text-muted-foreground bg-fill rounded-container px-4 py-3 text-center"
              >
                {t`This conversation is read-only.`}
              </p>
            ) : dm.request.sendLocked ? (
              <DmOutgoingRequestNote peerName={peerName} />
            ) : (
              <Composer
                name={peerName}
                busy={false}
                ready={dm.conversationId !== null}
                allowEmptySend={images.images.length > 0}
                draft={doc.text}
                onDraftChange={setDraft}
                editor={
                  <ComposerInput
                    ref={composerRef}
                    doc={doc}
                    onChangeDoc={setDoc}
                    onTriggerChange={setTrigger}
                    onSubmit={() => sendDraft()}
                    placeholder={t({ message: `Message ${ph({ name: peerName })}` })}
                    ariaLabel={t({ message: `Message ${ph({ name: peerName })}` })}
                    testID="dm-composer-input"
                  />
                }
                onSend={sendDraft}
                onStop={() => undefined}
                onTyping={dm.setTyping}
                chips={
                  trigger?.char === "$" || replyTo !== null || images.images.length > 0 ? (
                    <div className="flex flex-col gap-2">
                      {trigger?.char === "$" && (
                        <CashtagTriggerPicker
                          trigger={trigger}
                          onPick={(option) => {
                            if (
                              composerRef.current?.insert({
                                kind: "cashtag",
                                text: `$${option.id}`,
                                ref: option.id,
                              }) !== false
                            )
                              composerRef.current?.focus();
                          }}
                        />
                      )}
                      {replyTo !== null && (
                        <ReplyPreview
                          authorName={peerName}
                          excerpt={replyExcerpt}
                          onCancel={() => setReplyTo(null)}
                        />
                      )}
                      <DmPendingImages draft={images} />
                    </div>
                  ) : null
                }
                notice={
                  <>
                    {
                      secretNotice(draft, { block: "dm-secret-block", hint: "dm-secret-hint" })
                        ?.node
                    }
                    <DmImageDraftNotice draft={images} />
                  </>
                }
                leading={<DmAttachImageButton draft={images} />}
              />
            )}
          </>
        }
      >
        <DmThreadMessages
          dm={dm}
          peerId={peerId}
          peerName={peerName}
          scrollRef={scrollRef}
          timeMarks={timeMarks}
          nowMs={nowMs}
          renderMessage={renderMessage}
        />
      </ChatSurface>
      <DmConfirmDialog
        open={unsendTarget !== null}
        title={t`Unsend message?`}
        description={i18n._(
          msg({
            message: `It’s removed for both of you. ${ph({ peerName })} may have already seen it.`,
          }),
        )}
        confirmLabel={t`Unsend`}
        testId="dm-unsend"
        pending={unsending}
        onOpenChange={(open) => !open && setUnsendTarget(null)}
        onConfirm={confirmUnsend}
      />
    </ChatCardRegistryProvider>
  );
}

/** 消息流本体（骨架 / 空态 / `ThreadList` 三态）；从 `DmThread` 拆出，SIG-242 收口，只搬 JSX。 */
function DmThreadMessages({
  dm,
  peerId,
  peerName,
  scrollRef,
  timeMarks,
  nowMs,
  renderMessage,
}: {
  readonly dm: DirectConversation;
  readonly peerId: string;
  readonly peerName: string;
  readonly scrollRef: RefObject<HTMLDivElement | null>;
  readonly timeMarks: ReadonlyMap<string, ChatTimeMark>;
  readonly nowMs: number;
  readonly renderMessage: (message: ChatMessageView) => ReactNode;
}) {
  const { thread } = dm;
  const items = thread.items;
  if (dm.conversationId === null || (items.length === 0 && !thread.isEmpty))
    return (
      <>
        <ThreadSkeleton column={COLUMN} compact={false} />
        <div className="flex-1" />
      </>
    );
  if (items.length === 0)
    return (
      <div
        className={cn(
          COLUMN,
          "text-muted-foreground text-body flex flex-1 items-center justify-center px-6",
        )}
      >
        <Trans>Say hi to {peerName}.</Trans>
      </div>
    );
  return (
    <ThreadList<ChatMessageView, number>
      scrollRef={scrollRef}
      conversationId={dm.conversationId ?? peerId}
      messages={items}
      syncState={thread.syncState}
      readBoundary={thread.readBoundary}
      unreadRule={thread.unreadRule}
      readingAnchor={null}
      saveReadingAnchor={() => undefined}
      hasOlder={thread.hasOlder}
      loadingOlder={thread.loadingOlder}
      loadOlder={thread.loadOlder}
      compact={false}
      column={COLUMN}
      renderLeading={(message) => {
        const mark = timeMarks.get(message.id);
        return mark === undefined ? null : <DateDivider mark={mark} now={nowMs} />;
      }}
      renderMessage={renderMessage}
      tail={dm.peerTyping ? <TypingIndicator /> : null}
      onAwayChange={() => undefined}
    />
  );
}

function TypingIndicator() {
  const { t } = useLingui();
  return (
    <div data-testid="dm-typing" className="text-caption text-muted-foreground pb-2">
      {t`typing…`}
    </div>
  );
}

/** 陌生人会话常驻安全条（ADR-0252 §7，SIGLA-2146）：对没关注的人反复提醒，不可关闭。 */
function DmSafetyBar() {
  return (
    <div
      data-testid="dm-safety-bar"
      className="border-hair bg-fill-2 flex w-full justify-center border-b"
    >
      <div className="text-caption text-muted-foreground flex w-full max-w-[720px] items-start gap-2 px-6 py-2">
        <ShieldAlert aria-hidden="true" className="text-warning mt-0.5 size-3.5 shrink-0" />
        <Trans>
          Sigla will never ask for your private keys or recovery phrase, or ask you to sign anything
          here.
        </Trans>
      </div>
    </div>
  );
}
