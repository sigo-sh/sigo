// 一个 bot 的线程（SIGLA-1656）：消息流 + 发送框。线程读外置 store（`useBotChat`），连接器 `<ThreadSync>` 挂在
// `Suspense fallback={null}` 里——换票挂起不挡线程画面（SIGLA-1897）。Run 摘要随消息 metadata，展开详情才懒加载。
// 列表、落点、翻页、阅读锚点、未读分界在 `ThreadList`（SIGLA-1899）；只有[[空线程]]才出起手提示，同步中是副本或骨架。
// 一 bot 恒一条线程：没有「新对话」/ 重答 UI（服务端忽略 clear / regenerate 帧）。
// 版式借鉴 Grok（SIGLA-1673）：输入栏浮在列表上，列表按实测高度补底距；顶部是原生导航栏（SIGLA-1697），
// 透明时列表按 `insetTop`（栏盖住的高度）补顶距、滚到玻璃底板下方。
// 空对话给头像 + 起手提示（`BotThreadEmpty`，SIGLA-1681）；发送与确认提议受理给一次轻触感。
// 托管模式当日额度用完（ADR-0239 §9，SIGLA-1946）：输入栏上方换成耗尽卡、输入栏锁住，占位说何时恢复。
// SIG-248：渲染切到统一聊天界面（ADR-0365 §4）——消息由 `@sigla/bot` 投影成 `ChatMessageView`，卡片按 kind 注册进
// `CardSlot`，本文件只剩组件装配与线程级交互。
import { Suspense, useEffect, useState, type ReactElement } from "react";
import { Pressable, Text, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useLingui } from "@lingui/react/macro";
import { useQueryClient } from "@tanstack/react-query";
import type { UIMessage } from "ai";
import { useRouter } from "expo-router";

import { approvalIndexOf } from "@sigla/agent-tooling";
import {
  ThreadSyncProvider,
  useAnswerApproval,
  useAutoSendDraft,
  useBotAccess,
  useBotChat,
  useBotModelAccess,
  useBotProfile,
  useChatActionClock,
  useConnectionGeneration,
  useMessageFocus,
  type BotChat,
  type BotView,
  type BotVisibility,
  type ChatAttachment,
} from "@sigla/bot";
import {
  allowedLinksOf,
  BOT_QUICK_REACTIONS,
  BotApiError,
  botThreadModelOf,
  chatInputBlock,
  ownerKeyFailures,
  profileMemorySnapshotOf,
  threadEditErrorMessage,
  threadRemoveErrorMessage,
  webSourcesOf,
  type BotChatViewBase,
} from "@sigla/bot/shell";
import {
  chatTextOf,
  plainTextOf,
  type ChatAction,
  type ChatMessageView,
  type ChatThreadModel,
} from "@sigla/chat-kernel";
import { useExecutionTargetThreadState } from "@sigla/execution-target";
import { threadUsesComputer } from "@sigla/execution-target/shell";
import type { MarketDataDemand } from "@sigla/shared-kernel";
import { useBotSkills } from "@sigla/skills";
import { useExecutionApprovalAnswer } from "@sigla/trade-execution";

import { threadItemTypeOf } from "../../../platform/chat/thread/threadScroll";
import type { ThreadSource } from "../../../platform/chat/thread/threadSource";
import { ThreadList } from "../../../platform/chat/ThreadList";
import { useScreenVisibility } from "../../../platform/chat/useScreenVisibility";
import { notify } from "../../../platform/feedback/feedback";
import { hapticImpact } from "../../../platform/haptics/haptics";
import { showBotThread } from "../../../platform/notifications/visibleBotThread";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import type { UserSessionMetadata } from "../../../platform/users/userSessionAccess";
import {
  ChatCardRegistryProvider,
  ChatSurface,
  DateDivider,
  Icon,
  MessageActions,
  MessageRow,
  Sheet,
  Spinner,
  useConfirmDestructive,
  useCopy,
  useSheetWith,
  type IconName,
} from "../../../ui";
import { botCardRegistryOf, botChatContentOf, type BotChatContentContext } from "./botCardRegistry";
import { BotThreadEmpty } from "./BotThreadEmpty";
import { BotThreadFooter } from "./BotThreadFooter";
import { ApprovalSessionContext } from "./cards/approvalSession";
import { BotComputerStatusLine } from "./cards/computer/BotComputerExecCard";
import { openWebSource } from "./cards/openWebSource";
import type { ProposalAnswering } from "./cards/proposalAnswering";
import { useMemoryUndo } from "./memory/useMemoryUndo";
import { useSaveAsSkillDraft } from "./skills/useSaveAsSkillDraft";
import { useSkillWriteUndo } from "./skills/useSkillWriteUndo";
import { StrategyCardSheetsHost } from "./StrategyCardSheetsHost";
import { sendMessage } from "./thread/sendMessage";

interface ThreadProps {
  session: UserSessionMetadata;
  /** 线程归属的 bot（空对话显示头像与名字）。 */
  bot: BotView;
  demand: MarketDataDemand;
  onOpenModelSettings: () => void;
  /** 浮在列表上方的顶栏高度（列表顶部内边距）。 */
  insetTop: number;
  /** 预填进输入框的草稿（访客首页带来的首条消息，SIGLA-1953）。 */
  initialDraft?: string;
  /** 连上且可发时自动发出 `initialDraft` 一次（未登录发送 → 登录后补发）；发不出（额度耗尽等）就留在输入框。 */
  autoSendDraft?: boolean;
  /** 随首条消息发出的待发附件（个人主页「问 Bot」的交易员地址卡）；输入栏上方以 chip 展示、可撤，发出后清空。 */
  initialAttachments?: readonly ChatAttachment[];
}

/** 键盘弹起时输入胶囊与键盘之间留的缝。 */
const KEYBOARD_GAP = 8;
/** `ChatComposer` 的最小底距（无 home indicator 时）：键盘弹起时与安全区一起按实际底距扣回。 */
const COMPOSER_MIN_BOTTOM = 12;

export function BotThread(props: ThreadProps) {
  // 连接身份与代号留在 Suspense 边界外（理由见 `useConnectionGeneration`）
  // 屏是否在眼前归壳（导航焦点）；前后台信号由注入的 runtime.visibility 给
  const screen = useScreenVisibility();
  const connection = useConnectionGeneration(screen);
  const queryClient = useQueryClient();
  // 首张 WS 票据到手前 useAgent 挂起（异步 query 走 `use()`）：只挂起连接器，线程照常渲染
  return (
    <>
      <Suspense fallback={null}>
        <ThreadSyncProvider
          session={props.session}
          botId={props.bot.botId}
          demand={props.demand}
          connection={connection}
          onTurnSettled={() => {
            // routine Run 收尾时检查状态也可能变了（按前缀失效）；确认卡批准后的刷新在 `useAnswerApproval`
            void queryClient.invalidateQueries({ queryKey: ["bot-profile"] });
            void queryClient.invalidateQueries({ queryKey: ["bot-routines"] });
            // 托管模式每次模型调用都扣额度：耗尽卡 / 输入栏锁跟着这一轮刷新
            void queryClient.invalidateQueries({ queryKey: ["bot-model-access"] });
          }}
        />
      </Suspense>
      <BotThreadBody {...props} screen={screen} />
    </>
  );
}

function BotThreadBody({
  session,
  bot,
  demand,
  onOpenModelSettings,
  insetTop,
  initialDraft,
  autoSendDraft = false,
  initialAttachments,
  screen,
}: ThreadProps & { screen: BotVisibility }) {
  const { botId } = bot;
  const { t, i18n } = useLingui();
  const insets = useSafeAreaInsets();
  const chat = useBotChat(session, botId);
  const side = useExecutionTargetThreadState(chat.thread);
  const proposalAnswerError = useProposalAnswerError();
  const answer = useAnswerApproval(session, botId, useExecutionApprovalAnswer(session));
  const answering: ProposalAnswering = {
    approvalId: answer.isPending ? (answer.variables?.approvalId ?? null) : null,
    approved: answer.variables?.approved ?? false,
    errorFor: answer.isError ? (answer.variables?.approvalId ?? null) : null,
    error: proposalAnswerError(answer.error),
    onAnswer: (approvalId, approved, fields, autoOwn, catalogDescription) =>
      answer.mutate(
        {
          approvalId,
          approved,
          ...(fields === undefined ? {} : { fields }),
          ...(autoOwn === true ? { autoOwn } : {}),
          ...(catalogDescription === undefined ? {} : { catalogDescription }),
        },
        // 批准后执行成功才震；拒绝不震
        { onSuccess: (status) => (status === "executed" ? hapticImpact() : undefined) },
      ),
  };
  const modelAccess = useBotModelAccess(session, demand);
  const inputBlock = chatInputBlock(
    modelAccess.data,
    ownerKeyFailures(useBotAccess(session, demand)),
    chat.rejectReason,
  );
  const locked = inputBlock !== null;
  const autoSend = useAutoSendDraft({
    draft: initialDraft,
    enabled: autoSendDraft,
    accessKnown: modelAccess.data !== undefined,
    blocked: locked,
    ready: chat.ready,
    busy: chat.busy,
    post: (text) => sendMessage(chat, text, locked),
  });
  const last = chat.messages.at(-1);
  const approvals = approvalIndexOf(chat.messages);
  const focus = useMessageFocus(botId);
  // 记忆行判「已被改过」要现在的画像；撤销后线程里的回执推送把那一行变成「已撤销」（SIGLA-2024）
  const router = useRouter();
  const profile = useBotProfile(session, demand);
  const memoryUndo = useMemoryUndo(session);
  const openProfile = () => router.push("/bot-profile");
  // 自写 skill 回执行判「已被改过」要现在的库（SIGLA-2489）；消息菜单「Save as skill」固定措辞预填进输入框（ADR-0307 §8）
  const skills = useBotSkills(session, demand);
  const skillUndo = useSkillWriteUndo(session);
  const { draft: saveAsSkillDraft, saveAsSkill } = useSaveAsSkillDraft(session, demand);
  const { copy } = useCopy();
  const actionsSheet = useSheetWith<ChatMessageView>();
  // 回执「Generate address」（ADR-0305 §10）：去该 bot 的 Routine 列表并直接打开那条的编辑表单（生成地址在那里）
  const openRoutine = (routineId: string) =>
    router.push({ pathname: "/bot-routines", params: { bot: botId, routine: routineId } });
  // 前台正看着这条线程时，同一线程的 bot 推送不出系统横幅（`installNotificationHandler`）。
  const { userId } = session;
  useEffect(() => {
    if (!demand.display) return;
    return showBotThread({ userId, botId });
  }, [demand.display, userId, botId]);
  // 时间分隔的「今天 / 昨天」以挂载时刻为准（跨午夜不重算，会话重进即更新）。
  const [screenNowMs] = useState(() => Date.now());
  // 回复某条消息（SIG-250）：底栏上方出「正在回复」条，发送时随帧带上目标 id。
  const [replyTo, setReplyTo] = useState<ChatMessageView | null>(null);
  // 编辑 / 撤回自己的消息（SIG-256）：编辑回填到底栏输入框，撤回走系统确认门。
  const [editTarget, setEditTarget] = useState<ChatMessageView | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const confirm = useConfirmDestructive();
  const actionNowMs = useChatActionClock();

  // 卡片解码只读这些派生结果；拼装缓存在一次渲染内按消息 id 去重（part / 前后缀共用一份）。
  const contentContext: BotChatContentContext = {
    approvals,
    profile: profileMemorySnapshotOf(profile),
    skills: skills.data,
    computerTails: side.computerTails,
    computerStarting: side.computerStatus === "starting",
    desktopConfirmations: side.desktopConfirmations,
  };
  const contentCache = new Map<string, ReturnType<typeof botChatContentOf>>();
  const contentOf = (message: UIMessage): ReturnType<typeof botChatContentOf> => {
    const cached = contentCache.get(message.id);
    if (cached !== undefined) return cached;
    const content = botChatContentOf(message, contentContext);
    contentCache.set(message.id, content);
    return content;
  };
  const view: BotChatViewBase = {
    selfId: session.userId,
    nowMs: actionNowMs,
    canSaveAsSkill: saveAsSkill !== undefined,
    partCardsOf: (message) => contentOf(message).partCards,
    leadingCardsOf: (message) => contentOf(message).leading,
    trailingCardsOf: (message) => contentOf(message).trailing,
    allowedLinksOf: (message) => allowedLinksOf(webSourcesOf(message)),
  };
  const thread = botThreadModelOf(chat, view);
  // 已提交、bot 消息还没起头：线程尾部先挂一个「正在回复」
  const awaitingReply = chat.busy && last?.role === "user";
  // 流式中的那条还没有任何内容：占位转圈，别留一个空行。
  const streamingWithoutContent =
    chat.busy &&
    thread.items.at(-1)?.author.kind === "bot" &&
    thread.items.at(-1)?.content.length === 0;
  // 线程里用过云电脑：列表末尾恒显示「Computer is idle」（看线程不唤醒机器）。
  const usesComputer = threadUsesComputer(chat.messages);
  const registry = botCardRegistryOf({
    session,
    botId,
    botName: bot.name,
    ownerId: session.userId,
    demand,
    answering,
    memoryUndo,
    skillUndo,
    onStopComputer: () => chat.stop(),
    onOpenProfile: openProfile,
    onOpenRoutine: openRoutine,
  });

  const saveEdit = (text: string) => {
    if (editTarget === null) return;
    void thread.edit(editTarget.id, { text }).then((error) => {
      if (error === null) {
        hapticImpact();
        setEditTarget(null);
        setEditError(null);
      } else setEditError(threadEditErrorMessage(i18n, error));
    });
  };
  const cancelEdit = () => {
    setEditTarget(null);
    setEditError(null);
  };
  const runAction = (message: ChatMessageView, action: ChatAction) => {
    if (action === "copy") {
      const text = chatTextOf(message);
      if (text === null) return;
      copy(plainTextOf(text));
      notify(t`Copied`);
    } else if (action === "reply") {
      setReplyTo(message);
    } else if (action === "edit") {
      setReplyTo(null);
      setEditError(null);
      setEditTarget(message);
    } else if (action === "remove") {
      confirm({
        title: t`Unsend this message?`,
        message: t`It’s removed for everyone in this chat.`,
        confirmLabel: t`Unsend`,
        onConfirm: () => {
          void thread.remove(message.id).then((error) => {
            if (error !== null) notify(threadRemoveErrorMessage(i18n, error), "error");
          });
        },
      });
    } else if (action === "save-skill") {
      saveAsSkill?.();
    }
  };

  const renderMessage = (message: ChatMessageView) => (
    <MessageRow
      message={message}
      mine={message.author.kind === "human" && message.author.id === session.userId}
      actions={thread.actionsOf(message)}
      onAction={(action) => runAction(message, action)}
      onReact={(emoji) => void thread.react(message.id, emoji)}
      onOpenActions={(target) => void actionsSheet.present(target)}
      onOpenEntity={(entity) => {
        if (entity.kind === "link") openWebSource(entity.href);
      }}
    />
  );

  return (
    // 策略卡的摘要 / 启动模拟 sheet 由对话屏持有（SIGLA-2189），卡片经 context 呈现
    <StrategyCardSheetsHost session={session} botId={botId} demand={demand}>
      {/* 输入栏自带底部安全区：键盘弹起时把这段扣回来，只留一道缝 */}
      <KeyboardAvoidingView
        behavior="padding"
        automaticOffset
        keyboardVerticalOffset={KEYBOARD_GAP - Math.max(insets.bottom, COMPOSER_MIN_BOTTOM)}
        // 第三方组件不经 NativeWind 映射 className，直接给 style
        style={{ flex: 1 }}
      >
        <ApprovalSessionContext.Provider value={{ session, demand }}>
          <ChatCardRegistryProvider registry={registry}>
            <ChatSurface
              footer={
                <ThreadComposer
                  chat={chat}
                  session={session}
                  bot={bot}
                  demand={demand}
                  inputBlock={inputBlock}
                  locked={locked}
                  modelAccess={modelAccess.data}
                  autoSend={autoSend}
                  editTarget={editTarget}
                  editError={editError}
                  onSaveEdit={saveEdit}
                  onCancelEdit={cancelEdit}
                  initialAttachments={initialAttachments}
                  injectedDraft={saveAsSkillDraft}
                  onOpenModelSettings={onOpenModelSettings}
                  onOpenRoutine={openRoutine}
                  replyTo={replyTo}
                  onCancelReply={() => setReplyTo(null)}
                />
              }
            >
              {(footerHeight) => (
                <ThreadMessages
                  chat={chat}
                  bot={bot}
                  thread={thread}
                  screenNowMs={screenNowMs}
                  usesComputer={usesComputer}
                  awaitingReply={awaitingReply}
                  streamingWithoutContent={streamingWithoutContent}
                  renderMessage={renderMessage}
                  focus={focus}
                  screen={screen}
                  insetTop={insetTop}
                  insetBottom={footerHeight}
                  locked={locked}
                />
              )}
            </ChatSurface>
          </ChatCardRegistryProvider>
        </ApprovalSessionContext.Provider>
      </KeyboardAvoidingView>
      <Sheet controller={actionsSheet.controller} testID="bot-message-actions-sheet">
        {actionsSheet.subject !== null &&
          (() => {
            const subject = actionsSheet.subject;
            const runId = runIdOfMessage(subject);
            return (
              <MessageActions
                actions={thread.actionsOf(subject)}
                reactions={subject.reactions}
                quickReactions={BOT_QUICK_REACTIONS}
                onAction={(action) => runAction(subject, action)}
                onReact={(emoji) => {
                  void thread.react(subject.id, emoji);
                  void actionsSheet.controller.confirm();
                }}
                menuExtras={(close) =>
                  runId === null ? null : (
                    <BotMenuRow
                      testID="bot-message-action-run"
                      icon="receipt-outline"
                      label={t`Copy run ID`}
                      onPress={() => {
                        close();
                        copy(runId);
                        notify(t`Copied`);
                      }}
                    />
                  )
                }
                onClose={() => void actionsSheet.controller.confirm()}
              />
            );
          })()}
      </Sheet>
    </StrategyCardSheetsHost>
  );
}

/** 编辑目标回填底栏的纯文字（没有正文 / 卡片 → 空串）。 */
function editDraftOf(message: ChatMessageView): string {
  const text = chatTextOf(message);
  return text === null ? "" : plainTextOf(text);
}

/** 底栏（SIG-256 编辑态也在这里）：编辑中回填目标正文、换 key 重挂输入框，其余照常交给 `BotThreadFooter`。 */
function ThreadComposer({
  chat,
  session,
  bot,
  demand,
  inputBlock,
  locked,
  modelAccess,
  autoSend,
  editTarget,
  editError,
  onSaveEdit,
  onCancelEdit,
  initialAttachments,
  injectedDraft,
  onOpenModelSettings,
  onOpenRoutine,
  replyTo,
  onCancelReply,
}: {
  readonly chat: BotChat;
  readonly session: UserSessionMetadata;
  readonly bot: BotView;
  readonly demand: MarketDataDemand;
  readonly inputBlock: ReturnType<typeof chatInputBlock>;
  readonly locked: boolean;
  readonly modelAccess: ReturnType<typeof useBotModelAccess>["data"];
  readonly autoSend: ReturnType<typeof useAutoSendDraft>;
  readonly editTarget: ChatMessageView | null;
  readonly editError: string | null;
  readonly onSaveEdit: (text: string) => void;
  readonly onCancelEdit: () => void;
  readonly initialAttachments: readonly ChatAttachment[] | undefined;
  readonly injectedDraft: { readonly text: string; readonly n: number } | null;
  readonly onOpenModelSettings: () => void;
  readonly onOpenRoutine: (routineId: string) => void;
  readonly replyTo: ChatMessageView | null;
  readonly onCancelReply: () => void;
}) {
  const editDraft = editTarget === null ? undefined : editDraftOf(editTarget);
  return (
    <BotThreadFooter
      chat={chat}
      session={session}
      botId={bot.botId}
      bot={bot}
      demand={demand}
      inputBlock={inputBlock}
      locked={locked}
      modelAccess={modelAccess}
      composerKey={editTarget === null ? autoSend.composerKey : `edit:${editTarget.id}`}
      composerDraft={editTarget === null ? autoSend.composerDraft : editDraft}
      editing={editTarget !== null}
      editError={editError}
      onSaveEdit={onSaveEdit}
      onCancelEdit={onCancelEdit}
      initialAttachments={initialAttachments}
      injectedDraft={injectedDraft}
      onOpenModelSettings={onOpenModelSettings}
      onOpenRoutine={onOpenRoutine}
      replyTo={replyTo}
      onCancelReply={onCancelReply}
    />
  );
}

/** 消息区：空线程给起手提示，否则统一列表 + 尾部状态（云电脑待机 / 正在回复）。 */
function ThreadMessages({
  chat,
  bot,
  thread,
  screenNowMs,
  usesComputer,
  awaitingReply,
  streamingWithoutContent,
  renderMessage,
  focus,
  screen,
  insetTop,
  insetBottom,
  locked,
}: {
  readonly chat: BotChat;
  readonly bot: BotView;
  readonly thread: ChatThreadModel<string | null, ChatAttachment>;
  readonly screenNowMs: number;
  readonly usesComputer: boolean;
  readonly awaitingReply: boolean;
  readonly streamingWithoutContent: boolean;
  readonly renderMessage: (message: ChatMessageView) => ReactElement;
  readonly focus: ReturnType<typeof useMessageFocus>;
  readonly screen: BotVisibility;
  readonly insetTop: number;
  readonly insetBottom: number;
  readonly locked: boolean;
}) {
  const { t } = useLingui();
  const threadSource: ThreadSource<ChatMessageView, string | null> = {
    messages: thread.items,
    syncState: thread.syncState,
    hasOlder: thread.hasOlder,
    loadingOlder: thread.loadingOlder,
    loadOlder: thread.loadOlder,
    readBoundary: thread.readBoundary,
    readingAnchor: chat.readingAnchor,
    saveReadingAnchor: chat.saveReadingAnchor,
  };
  if (chat.isEmpty)
    return (
      <BotThreadEmpty
        name={bot.name}
        avatar={bot.avatar}
        insetTop={insetTop}
        insetBottom={insetBottom}
        onSend={(text) => sendMessage(chat, text, locked)}
      />
    );
  return (
    <ThreadList<ChatMessageView, string | null>
      thread={threadSource}
      focus={focus}
      unreadRule={thread.unreadRule}
      screen={screen}
      insetTop={insetTop}
      insetBottom={insetBottom}
      renderMessage={renderMessage}
      createdAtOf={(message) => (message.createdAt === "" ? null : message.createdAt)}
      itemTypeOf={threadItemTypeOf}
      renderTimeMark={(mark) => <DateDivider mark={mark} now={screenNowMs} />}
      tail={
        usesComputer || awaitingReply || streamingWithoutContent ? (
          <View className="gap-1.5 px-gutter py-1">
            {usesComputer && <BotComputerStatusLine status="idle" />}
            {(awaitingReply || streamingWithoutContent) && (
              <View className="items-start py-1">
                <Spinner tone="neutral" accessibilityLabel={t`Bot is replying`} />
              </View>
            )}
          </View>
        ) : null
      }
    />
  );
}

/** 一条消息挂着的已收尾 Run：卡片解码时把 `RunSummaryMetadata` 放在 `bot/run-details` 载荷里。 */
function runIdOfMessage(message: ChatMessageView): string | null {
  for (const block of message.content) {
    if (block.type !== "card" || block.kind !== "bot/run-details") continue;
    const payload = block.payload;
    if (typeof payload !== "object" || payload === null || !("runId" in payload)) continue;
    const { runId } = payload;
    if (typeof runId === "string") return runId;
  }
  return null;
}

/** 统一动作菜单里的 bot 专属项（SIG-248 迁统一界面后补回 Copy run ID）。 */
function BotMenuRow({
  testID,
  icon,
  label,
  onPress,
}: {
  readonly testID: string;
  readonly icon: IconName;
  readonly label: string;
  readonly onPress: () => void;
}) {
  const colors = useThemeColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className="min-h-[48px] flex-row items-center gap-3 px-gutter"
    >
      <Icon name={icon} size={20} color={colors.foreground} />
      <Text className="text-body text-foreground">{label}</Text>
    </Pressable>
  );
}

function useProposalAnswerError(): (error: Error | null) => string {
  const { t } = useLingui();
  return (error) => {
    const failure = error instanceof BotApiError ? error.failure : "unknown";
    if (failure === "approval_not_pending")
      return t`This card was already answered or has expired.`;
    if (failure === "needs_authorization")
      return t`Grant permission at the service first, then try again.`;
    return t`Couldn’t reach Bot. Check your connection and try again.`;
  };
}
