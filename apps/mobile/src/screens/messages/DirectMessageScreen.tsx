// 私信页（ADR-0252 §10，SIGLA-2135；SIG-246 起走统一聊天界面，ADR-0365）：复用 Bot 线程的列表 / 输入栏 / 待发送队列，
// 差异只在头部、左右气泡与消息请求条（SIGLA-2137）。消息只认 `@sigla/chat-kernel` 的统一视图（`dm.thread`），
// 由 `ui/patterns/chat` 渲染；可做的操作由 social 的 `actionsOf` 算。私信专属块经插槽注入：分享卡（`CardSlot`）、
// 图片、Seen / 已作为请求发送、密钥拦截、撤回确认。外链经中转页（SIGLA-2146）。
// 状态：open 幂等 get-or-create（进入即开，空会话对双方不可见）；WS 只连这一个会话；看着会话时推进已读。
// 发送走包内队列：乐观 pending、ack / 回显确认、失败可重试、离线排队、杀进程后从副本续发（ADR-0252 第 17 条）。
import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useQueryClient } from "@tanstack/react-query";
import { useLocalSearchParams, useRouter } from "expo-router";

import {
  chatTextOf,
  EMPTY_COMPOSER_DOC,
  plainTextOf,
  richTextEntitiesOf,
  type ChatAction,
  type ChatMessageView,
  type ComposerDoc,
  type ComposerTrigger,
} from "@sigla/chat-kernel";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import {
  useDirectConversation,
  useDmInbox,
  useDmSession,
  useInboxEntryMuted,
  type DirectConversation,
  type DmCard as DmCardModel,
  type DmRequestAction,
  type DmRequestSpamSignal,
  type ReportReason,
} from "@sigla/social";
import {
  DIRECT_CHAT_CARD_KINDS,
  directChatAttachmentsOf,
  directChatCardOf,
  DM_QUICK_REACTIONS,
  dmCardTargetOf,
  dmOpenKey,
  scanDmSecret,
} from "@sigla/social/shell";
import { useUserBlock, useUserFollowing } from "@sigla/users";

import { ComposerInput, type ComposerInputHandle } from "../../platform/chat/ComposerInput";
import type { ThreadSource } from "../../platform/chat/thread/threadSource";
import { ThreadList } from "../../platform/chat/ThreadList";
import { ThreadSkeleton } from "../../platform/chat/ThreadSkeleton";
import { useScreenVisibility } from "../../platform/chat/useScreenVisibility";
import { notify } from "../../platform/feedback/feedback";
import { hapticImpact } from "../../platform/haptics/haptics";
import { ScreenDemandBoundary } from "../../platform/navigation/ScreenDemandBoundary";
import { useScreenDemand } from "../../platform/navigation/screenDemandContext";
import { ScreenErrorBoundary } from "../../platform/navigation/ScreenErrorBoundary";
import { dismissDmNotifications } from "../../platform/notifications/dmNotificationCenter";
import { showDmConversation } from "../../platform/notifications/visibleDmConversation";
import { useDmPeer } from "../../platform/social/useDmPeer";
import { useDmRequestReputation } from "../../platform/social/useDmRequestReputation";
import { useThemeColors } from "../../platform/theme/useThemeColors";
import {
  ChatCardRegistryProvider,
  ChatComposer,
  ChatSurface,
  DateDivider,
  Header,
  Icon,
  MessageActions,
  MessageRow,
  ReplyPreview,
  Screen,
  Sheet,
  StatePanel,
  useConfirmDestructive,
  useHeaderOverlap,
  useSheetWith,
  type ChatCardRegistry,
} from "../../ui";
import { CashtagTriggerPicker } from "./CashtagTriggerPicker";
import { DmAttachments } from "./DmAttachments";
import { DmCard } from "./DmCard";
import { DmConversationMenu } from "./DmConversationMenu";
import { DmImageDraftRow, useDmImageDraft } from "./DmImageDraft";
import { DmReportSheet, type DmReportRequest } from "./DmReportSheet";
import { DmIncomingRequestBanner, DmOutgoingRequestNote } from "./DmRequestBanner";
import { DmTermsGate } from "./DmTermsGate";
import { useChatCashtagNavigation } from "./useMobileChatCashtagNavigation";

/** 键盘弹起时输入胶囊与键盘之间留的缝（与 Bot 对话屏同一份）。 */
const KEYBOARD_GAP = 8;
/** `ChatComposer` 的最小底距（无 home indicator 时）。 */
const COMPOSER_MIN_BOTTOM = 12;

/** 引用摘录：消息正文转纯文本；无正文（卡片 / 附件）时无摘录。 */
function replyExcerptOf(message: ChatMessageView): string | null {
  const text = chatTextOf(message);
  return text === null ? null : plainTextOf(text);
}

export function DirectMessageScreen() {
  return (
    <ScreenErrorBoundary scope="dm">
      <ScreenDemandBoundary>
        <DirectMessageScreenBody />
      </ScreenDemandBoundary>
    </ScreenErrorBoundary>
  );
}

function DirectMessageScreenBody() {
  const { t } = useLingui();
  const params = useLocalSearchParams<{ userId?: string | string[] }>();
  const peerId = typeof params.userId === "string" ? params.userId : "";
  const session = useDmSession();
  const peer = useDmPeer(peerId);

  return (
    <Screen surface="chat" underHeader testID="dm-screen">
      {session === null ? (
        <>
          <Header title={peer.name} border={false} />
          <StatePanel testID="dm-signed-out" fill message={t`Log in to send messages.`} />
        </>
      ) : (
        <SignedInDirectMessage session={session} peerId={peerId} peer={peer} />
      )}
    </Screen>
  );
}

function SignedInDirectMessage({
  session,
  peerId,
  peer,
}: {
  readonly session: { readonly userId: string; readonly apiOrigin: string | null };
  readonly peerId: string;
  readonly peer: ReturnType<typeof useDmPeer>;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const demand = useScreenDemand();
  const insetTop = useHeaderOverlap();
  const dm = useDirectConversation({ userId: session.userId }, peerId, demand);
  const inbox = useDmInbox({ userId: session.userId }, demand);
  const entry = inbox.entries.find((candidate) => candidate.conversationId === dm.conversationId);
  const muted = useInboxEntryMuted(entry ?? { mutedUntil: null });
  const reputation = useDmRequestReputation(peerId, dm.request.incoming, demand);
  const block = useUserBlock(session.apiOrigin, peerId, peerId !== "");
  const confirm = useConfirmDestructive();
  const reportSheet = useSheetWith<DmReportRequest>();
  const conversationId = dm.conversationId;
  const requestSignal: DmRequestSpamSignal | null = entry?.requestSignal ?? null;
  const handle = peer.user?.username === undefined ? peer.name : `@${peer.user.username}`;
  const reportError = t`Couldn’t update this conversation. Please try again.`;

  const updateInbox = (action: Promise<void>) => {
    void action.catch(() => notify(reportError, "error"));
  };
  const backToList = () => router.back();
  const clearHistory = () => {
    if (conversationId === null) return;
    void inbox
      .clearHistory(conversationId)
      .then(backToList)
      .catch(() => notify(reportError, "error"));
  };
  const blockPeer = () => {
    void block
      .block()
      .then(backToList)
      .catch(() => notify(reportError, "error"));
  };
  const blockAndReport = async (reason: ReportReason): Promise<boolean> => {
    const firstRequest = dm.thread.items.find(
      (message) => message.author.id !== session.userId && message.seq !== null,
    );
    // 举报失败不挡屏蔽：这是「Block and report」，屏蔽是主意图。
    if (firstRequest !== undefined) await dm.reportMessage(firstRequest.id, reason);
    const blocked = await block.block().then(
      () => true,
      () => false,
    );
    const deleted = await dm.respondToRequest("delete");
    if (!blocked || !deleted) return false;
    backToList();
    return true;
  };
  const report = (request: DmReportRequest, reason: ReportReason): Promise<boolean> => {
    switch (request.mode) {
      case "user":
        return dm.reportUser(reason);
      case "block-request":
        return blockAndReport(reason);
      case "message":
        return request.item === null
          ? Promise.resolve(false)
          : dm.reportMessage(request.item.id, reason);
      case "group":
      case "remove-message":
        return Promise.resolve(false);
    }
  };
  const headerActions =
    dm.readOnly || dm.status !== "ready" ? undefined : (
      <DmConversationMenu
        handle={handle}
        muted={muted}
        onViewProfile={() =>
          router.push({ pathname: "/users/[userId]", params: { userId: peerId } })
        }
        onMute={(duration) => {
          if (conversationId === null) return;
          updateInbox(inbox.mute(conversationId, duration));
        }}
        onClearHistory={() =>
          confirm({
            message: i18n._(
              msg({
                message: `This clears the conversation for you only. ${ph({ name: peer.name })} keeps their history.`,
              }),
            ),
            confirmLabel: t`Clear history`,
            onConfirm: clearHistory,
          })
        }
        onBlock={() =>
          confirm({
            message: i18n._(
              msg({
                message: `${ph({ name: peer.name })} won’t be able to message or follow you, and any follow between you is removed. You can unblock from their profile.`,
              }),
            ),
            confirmLabel: t`Block`,
            onConfirm: blockPeer,
          })
        }
        onReport={() =>
          void reportSheet.present({
            mode: "user",
            item: null,
            name: peer.name,
            handle,
          })
        }
      />
    );

  return (
    <>
      {/* 对方注销后资料被 users 隐藏：只靠 open 的 readOnly 区分「已注销」与「资料没加载出来」(SIGLA-2141)。 */}
      <Header
        title={dm.readOnly ? t`Deactivated user` : peer.name}
        titleView={
          dm.readOnly ? undefined : (
            <DmPeerTitle name={peer.name} official={peer.user?.badge === "official"} />
          )
        }
        border={false}
        right={headerActions}
      />
      {dm.status === "terms-required" ? (
        <DmTermsGate onAccept={dm.acceptTerms} />
      ) : (
        <DmThread
          key={`${session.userId}:${peerId}`}
          selfId={session.userId}
          apiOrigin={session.apiOrigin}
          peerId={peerId}
          peerName={peer.name}
          insetTop={insetTop}
          dm={dm}
          demand={demand}
          requestSignal={requestSignal}
          reputation={reputation}
          onBlockAndReport={() =>
            void reportSheet.present({
              mode: "block-request",
              item: null,
              name: peer.name,
              handle,
            })
          }
          onReportMessage={(message) =>
            void reportSheet.present({
              mode: "message",
              item: message,
              name: peer.name,
              handle,
            })
          }
        />
      )}
      <DmReportSheet sheet={reportSheet} onReport={report} />
    </>
  );
}

function DmThread({
  selfId,
  apiOrigin,
  peerId,
  peerName,
  insetTop,
  dm,
  demand,
  requestSignal,
  reputation,
  onBlockAndReport,
  onReportMessage,
}: {
  readonly selfId: string;
  readonly apiOrigin: string | null;
  readonly peerId: string;
  readonly peerName: string;
  readonly insetTop: number;
  readonly dm: DirectConversation;
  readonly demand: MarketDataDemand;
  readonly requestSignal: DmRequestSpamSignal | null;
  readonly reputation: ReturnType<typeof useDmRequestReputation>;
  readonly onBlockAndReport: () => void;
  readonly onReportMessage: (message: ChatMessageView) => void;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const cashtag = useChatCashtagNavigation();
  const screen = useScreenVisibility();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const following = useUserFollowing(apiOrigin, peerId, peerId !== "");
  const isStranger = following.query.data?.isFollowing === false;
  // 统一输入框（ADR-0365 §9，SIG-249）：正文 + entity 区间归 `@sigla/chat-kernel`。
  const [doc, setDoc] = useState<ComposerDoc>(EMPTY_COMPOSER_DOC);
  const [trigger, setTrigger] = useState<ComposerTrigger | null>(null);
  const composerRef = useRef<ComposerInputHandle>(null);
  // 外部改写（发送后清空 / 进入编辑）要重挂原生输入框；打字走 onChangeDoc，不动 epoch。
  const [composerEpoch, setComposerEpoch] = useState(0);
  const draft = doc.text;
  const setDraft = (text: string) => {
    setDoc(text === "" ? EMPTY_COMPOSER_DOC : { text, entities: [] });
    setComposerEpoch((epoch) => epoch + 1);
  };
  const [nowMs] = useState(() => Date.now());
  const draftSecret = scanDmSecret(draft);
  const images = useDmImageDraft(dm.uploadImage, !dm.readOnly && !dm.request.sendLocked);
  // 输入栏的两种带上下文形态（SIGLA-2139）：引用回复 / 编辑。null = 普通发消息。
  const [composerTarget, setComposerTarget] = useState<{
    readonly kind: "reply" | "edit";
    readonly item: ChatMessageView;
  } | null>(null);
  const actionsSheet = useSheetWith<ChatMessageView>();
  const confirm = useConfirmDestructive();
  const { thread } = dm;
  const items = thread.items;
  const threadSource: ThreadSource<ChatMessageView, number> = {
    messages: items,
    syncState: thread.syncState,
    hasOlder: thread.hasOlder,
    loadingOlder: thread.loadingOlder,
    loadOlder: thread.loadOlder,
    readBoundary: thread.readBoundary,
    // 私信暂不落阅读锚点（照稿还原归 SIGLA-2149）：进来恒贴底
    readingAnchor: null,
    saveReadingAnchor: () => undefined,
  };
  const ready = dm.conversationId !== null;
  // 前台正看着这条会话：同会话推送不出横幅，进来时撤掉通知中心里它的旧通知（SIGLA-2143）。
  const visibleConversationId = dm.conversationId;
  useEffect(() => {
    if (!demand.display || visibleConversationId === null) return;
    void dismissDmNotifications([visibleConversationId], selfId);
    return showDmConversation({ userId: selfId, conversationId: visibleConversationId });
  }, [demand.display, selfId, visibleConversationId]);
  const lastMine = items.findLast((item) => item.author.id === selfId && item.seq !== null);
  const seenLastMine =
    dm.peerRead !== null && lastMine?.seq != null && dm.peerRead.seq >= lastMine.seq;
  const respondToRequest = async (action: DmRequestAction) => {
    const ok = await dm.respondToRequest(action);
    // 删除后会话对我隐藏：回到会话列表
    if (ok && action === "delete") router.back();
    return ok;
  };
  const closeComposerTarget = () => {
    setComposerTarget(null);
    setDraft("");
  };
  const openCard = (card: DmCardModel) => {
    const target = dmCardTargetOf(card);
    switch (target.kind) {
      case "trade":
        router.push({ pathname: "/market/[...coin]", params: { coin: [target.coin] } });
        break;
      case "bot_run":
        router.push({ pathname: "/bot-chat", params: { bot: target.botId } });
        break;
      // 已发布策略详情页归 SIGLA-1928 的 UI 票；当前落 Bot 首页。
      case "strategy":
        router.push("/bot");
        break;
    }
  };
  const reportActionError = (error: string | null, editing: boolean) => {
    if (error === null) return;
    if (error === "SECRET_IN_MESSAGE")
      notify(t`This message looks like a wallet secret, so it wasn’t saved.`, "error");
    else if (editing && error === "EDIT_WINDOW_CLOSED")
      notify(t`Messages can only be edited in the first 15 minutes.`, "error");
    else if (!editing && error === "UNSEND_WINDOW_CLOSED")
      notify(t`Messages can only be unsent in the first 15 minutes.`, "error");
    else notify(t`Couldn’t update the message. Try again.`, "error");
  };
  const retryOpen = () => {
    void queryClient.invalidateQueries({ queryKey: dmOpenKey(selfId, peerId) });
  };
  const runAction = (message: ChatMessageView, action: ChatAction) => {
    if (action === "reply") setComposerTarget({ kind: "reply", item: message });
    else if (action === "edit") {
      setComposerTarget({ kind: "edit", item: message });
      // 回填正文时把实体区间一起带回输入框（SIG-255）：只回填文字会让 mention / cashtag 在保存时丢掉。
      const text = chatTextOf(message);
      setDoc(
        text === null
          ? EMPTY_COMPOSER_DOC
          : { text: plainTextOf(text), entities: richTextEntitiesOf(text) },
      );
      setComposerEpoch((epoch) => epoch + 1);
    } else if (action === "remove") {
      confirm({
        message: i18n._(
          msg({
            message: `Unsend this message? It’s removed for both of you. ${ph({ name: peerName })} may have already seen it.`,
          }),
        ),
        confirmLabel: t`Unsend`,
        onConfirm: () => {
          void thread.remove(message.id).then((error) => reportActionError(error, false));
        },
      });
    } else if (action === "report") onReportMessage(message);
    else if (action === "retry") thread.retry(message.id);
    else if (action === "discard") thread.discard(message.id);
  };
  const send = () => {
    if (!ready || (draft.trim() === "" && images.images.length === 0)) return;
    if (draftSecret?.severity === "block") {
      notify(
        draftSecret.kind === "mnemonic"
          ? t`This looks like a recovery phrase. Sigla won’t send it — never share it with anyone.`
          : t`This looks like a private key. Sigla won’t send it — never share it with anyone.`,
        "error",
      );
      return;
    }
    if (composerTarget?.kind === "edit") {
      const item = composerTarget.item;
      // 与发送同一份草稿形状：正文 + 输入框里的 entities（trim 与区间平移归内核，SIG-255）。
      void thread.edit(item.id, { text: draft, entities: doc.entities }).then((error) => {
        if (error === null) {
          hapticImpact();
          closeComposerTarget();
        } else reportActionError(error, true);
      });
      return;
    }
    if (
      thread.send({
        text: draft.trim(),
        entities: doc.entities,
        replyToId: composerTarget?.item.id ?? null,
        ...(images.images.length === 0 ? {} : { attachments: images.images }),
      })
    ) {
      hapticImpact();
      images.clear();
      closeComposerTarget();
    }
  };
  const cardRegistry: ChatCardRegistry = {
    renderers: Object.fromEntries(
      DIRECT_CHAT_CARD_KINDS.map((kind) => [
        kind,
        (payload: unknown) => <DmChatCard payload={payload} onOpen={openCard} />,
      ]),
    ),
  };
  const composer = (
    <>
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
      <ChatComposer
        testID="dm-composer"
        placeholder={i18n._(msg({ message: `Message ${ph({ name: peerName })}` }))}
        sendLabel={t({ message: "Send", context: "chat-send" })}
        stopLabel={t`Stop`}
        value={draft}
        onChangeText={setDraft}
        field={
          <ComposerInput
            key={`dm-composer-${String(composerEpoch)}`}
            ref={composerRef}
            doc={doc}
            onChangeDoc={(next) => {
              setDoc(next);
              dm.setTyping(next.text.trim() !== "");
            }}
            onTriggerChange={setTrigger}
            placeholder={i18n._(msg({ message: `Message ${ph({ name: peerName })}` }))}
            editable={!dm.readOnly}
            testID="dm-composer-input"
          />
        }
        busy={false}
        ready={ready}
        allowEmptySend={images.images.length > 0}
        onSend={send}
        onStop={() => undefined}
      />
    </>
  );

  if (dm.status === "request-blocked")
    return (
      // 不给「Retry」：重试只会再撞同一条门槛 / 额度；返回用头部返回键（误标 Retry 会让人以为重试能过）。
      <StatePanel
        testID="dm-request-blocked"
        fill
        message={
          dm.blockedReason === "quota"
            ? t`You’ve used today’s message requests. Try again tomorrow.`
            : t`You can message people once your username is 24 hours old or you’ve traded on Hyperliquid.`
        }
      />
    );
  if (dm.status === "unavailable")
    return (
      <StatePanel
        testID="dm-unavailable"
        fill
        message={t`You can’t message this user.`}
        retryLabel={t`Back to profile`}
        onRetry={() => router.back()}
      />
    );
  if (dm.status === "error")
    return (
      <StatePanel
        testID="dm-error"
        fill
        tone="short"
        message={t`Couldn’t open this conversation. Check your connection and try again.`}
        retryLabel={t`Try again`}
        onRetry={retryOpen}
      />
    );

  return (
    <KeyboardAvoidingView
      behavior="padding"
      automaticOffset
      keyboardVerticalOffset={KEYBOARD_GAP - Math.max(insets.bottom, COMPOSER_MIN_BOTTOM)}
      style={{ flex: 1 }}
    >
      <ChatCardRegistryProvider registry={cardRegistry}>
        <ChatSurface
          {...(isStranger ? { banner: <DmSafetyBar insetTop={insetTop} /> } : {})}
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
                <View
                  testID="dm-read-only"
                  style={{ paddingBottom: Math.max(insets.bottom, COMPOSER_MIN_BOTTOM) }}
                  className="mx-gutter mb-3 rounded-card bg-fill px-4 py-3"
                >
                  <Text className="text-center text-caption text-muted-foreground">
                    {t`This conversation is read-only.`}
                  </Text>
                </View>
              ) : dm.request.sendLocked ? (
                <View style={{ paddingBottom: Math.max(insets.bottom, COMPOSER_MIN_BOTTOM) }}>
                  <DmOutgoingRequestNote peerName={peerName} />
                </View>
              ) : (
                <>
                  {composerTarget !== null && (
                    <ReplyPreview
                      authorName={peerName}
                      excerpt={
                        composerTarget.kind === "edit" ? null : replyExcerptOf(composerTarget.item)
                      }
                      {...(composerTarget.kind === "edit" ? { label: t`Editing message` } : {})}
                      onCancel={closeComposerTarget}
                    />
                  )}
                  {composerTarget?.kind !== "edit" && <DmImageDraftRow draft={images} />}
                  {draftSecret !== null && (
                    <View
                      testID={
                        draftSecret.severity === "block" ? "dm-secret-block" : "dm-secret-hint"
                      }
                      className="mx-gutter mb-2 rounded-card bg-fill-2 px-3 py-2"
                    >
                      <Text
                        className={`text-caption ${
                          draftSecret.severity === "block" ? "text-short" : "text-warning"
                        }`}
                      >
                        {draftSecret.severity === "block"
                          ? draftSecret.kind === "mnemonic"
                            ? t`This looks like a recovery phrase. Sigla won’t send it — never share it with anyone.`
                            : t`This looks like a private key. Sigla won’t send it — never share it with anyone.`
                          : t`This looks like a wallet secret. Sigla will never ask for it.`}
                      </Text>
                    </View>
                  )}
                  {composer}
                </>
              )}
            </>
          }
        >
          {(footerHeight) =>
            dm.status === "opening" || (dm.conversationId === null && !dm.isEmpty) ? (
              <ThreadSkeleton
                testID="dm-thread-skeleton"
                insetTop={isStranger ? 0 : insetTop}
                insetBottom={footerHeight}
              />
            ) : dm.isEmpty ? (
              <View
                testID="dm-empty"
                className="flex-1 items-center justify-center px-gutter"
                style={{ paddingTop: isStranger ? 0 : insetTop, paddingBottom: footerHeight }}
              >
                <Text className="text-center text-body text-muted-foreground">
                  {i18n._(msg({ message: `Say hi to ${ph({ name: peerName })}.` }))}
                </Text>
              </View>
            ) : (
              <ThreadList
                thread={threadSource}
                focus={null}
                unreadRule={thread.unreadRule}
                screen={screen}
                insetTop={isStranger ? 0 : insetTop}
                insetBottom={footerHeight}
                renderMessage={(message) => {
                  const mine = message.author.id === selfId;
                  return (
                    <MessageRow
                      message={message}
                      mine={mine}
                      actions={thread.actionsOf(message)}
                      onAction={(action) => runAction(message, action)}
                      onReact={(emoji) => void thread.react(message.id, emoji)}
                      onOpenActions={(target) => void actionsSheet.present(target)}
                      onOpenEntity={(entity) => {
                        if (entity.kind === "link") {
                          router.push({ pathname: "/link", params: { url: entity.href } });
                          return;
                        }
                        cashtag.open(entity);
                      }}
                      isEntityOpenable={cashtag.isOpenable}
                      renderAttachments={(attachments) => (
                        <DmAttachments
                          conversationId={dm.conversationId}
                          messageId={message.seq === null ? null : message.id}
                          attachments={directChatAttachmentsOf(attachments)}
                          blurred={dm.request.incoming && !mine}
                          alignEnd={mine}
                        />
                      )}
                      labels={{
                        ...(message.removed === "moderator"
                          ? { removed: t`Removed by a moderator` }
                          : {}),
                        ...(message.statusReason === "peer-unreachable"
                          ? {
                              rejected: t`Not delivered. This person can’t receive your messages.`,
                            }
                          : {}),
                      }}
                      meta={
                        mine && message.status === "sent" ? (
                          dm.request.outgoing ? (
                            <Text testID="dm-message-request" className="text-caption text-text-3">
                              {t`Sent as a request`}
                            </Text>
                          ) : message.id === lastMine?.id && seenLastMine ? (
                            <Text testID="dm-message-seen" className="text-caption text-text-3">
                              {t`Seen`}
                            </Text>
                          ) : null
                        ) : null
                      }
                      footer={
                        message.underReview === "own" ? (
                          // 我自己被运营标待审的私信（SIGLA-2344）：气泡下多一行 Under review（与群消息同一句）。
                          <Text
                            testID={`dm-held-mine-${message.seq}`}
                            className="self-end px-gutter text-caption text-warning"
                          >
                            {t`Under review · Only you and moderators can see this`}
                          </Text>
                        ) : null
                      }
                    />
                  );
                }}
                createdAtOf={(message) => message.createdAt}
                renderTimeMark={(mark) => <DateDivider mark={mark} now={nowMs} />}
                testIDPrefix="dm"
                tail={dm.peerTyping ? <TypingIndicator /> : null}
              />
            )
          }
        </ChatSurface>
      </ChatCardRegistryProvider>
      <Sheet controller={actionsSheet.controller} testID="chat-message-actions-sheet">
        {actionsSheet.subject !== null && (
          <MessageActions
            actions={thread.actionsOf(actionsSheet.subject)}
            reactions={actionsSheet.subject.reactions}
            quickReactions={DM_QUICK_REACTIONS}
            onAction={(action) => runAction(actionsSheet.subject as ChatMessageView, action)}
            onReact={(emoji) => void thread.react(actionsSheet.subject?.id ?? "", emoji)}
            onClose={() => void actionsSheet.controller.confirm()}
          />
        )}
      </Sheet>
    </KeyboardAvoidingView>
  );
}

/** 分享卡插槽：壳按 kind 注册进 `CardSlot`；坏载荷画占位，不猜内容（ADR-0365 §4）。 */
function DmChatCard({
  payload,
  onOpen,
}: {
  readonly payload: unknown;
  readonly onOpen: (card: DmCardModel) => void;
}) {
  const { t } = useLingui();
  const card = directChatCardOf(payload);
  if (card === null)
    return (
      <View
        testID="dm-card-unavailable"
        className="border-hair max-w-[80%] rounded-card border border-dashed px-3 py-2"
      >
        <Text className="text-caption text-text-3">
          {t`This shared card is no longer available.`}
        </Text>
      </View>
    );
  return <DmCard card={card} onOpen={() => onOpen(card)} />;
}

function TypingIndicator() {
  const { t } = useLingui();
  return (
    <View className="px-1 pb-1">
      <Text testID="dm-typing" className="text-caption text-text-3">
        {t`typing…`}
      </Text>
    </View>
  );
}

/** 私信头的对方名字 + 运营徽章（ADR-0283 §6，SIGLA-2312）。 */
function DmPeerTitle({ name, official }: { readonly name: string; readonly official: boolean }) {
  const { t } = useLingui();
  return (
    <View className="flex-row items-center gap-1.5">
      <Text numberOfLines={1} className="text-body font-semibold">
        {name}
      </Text>
      {official && (
        <View
          testID="dm-official-badge"
          className="bg-fill-2 flex-row items-center rounded-full px-1.5 py-0.5"
        >
          <Text className="text-caption font-medium text-text-3">{t`Official`}</Text>
        </View>
      )}
    </View>
  );
}

/** 陌生人会话常驻安全条（ADR-0252 §7，SIGLA-2146）：对没关注的人反复提醒，不可关闭。 */
function DmSafetyBar({ insetTop }: { readonly insetTop: number }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  return (
    <View
      testID="dm-safety-bar"
      style={{ paddingTop: insetTop }}
      className="border-hair bg-fill-2 border-b"
    >
      <View className="mx-gutter flex-row items-start gap-2 py-2">
        <Icon name="shield-checkmark-outline" size={16} color={colors.warning} />
        <Text className="min-w-0 flex-1 text-caption text-muted-foreground">
          {t`Sigla will never ask for your private keys or recovery phrase, or ask you to sign anything here.`}
        </Text>
      </View>
    </View>
  );
}
