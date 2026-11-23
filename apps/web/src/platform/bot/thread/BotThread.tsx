// 一个 bot 的线程（SIGLA-1656；SIG-247 起走统一聊天界面，ADR-0365）：消息流 + 输入框。线程读外置 store（`useBotChat`），
// 连接器 `<ThreadSync>` 挂在 `Suspense fallback={null}` 里——换票挂起不挡线程画面（SIGLA-1897）。Run 摘要随消息 metadata，
// 展开详情才懒加载。
// 消息只认 `@sigla/chat-kernel` 的统一视图（`useBotThreadModel` 的 `ChatThreadModel`），由 `@sigla/widgets/chat` 渲染；
// bot 专属块（工具卡 / 确认卡 / 云电脑 / 运行摘要 / 入口标注）经 `CardSlot` 注册，解码在 `botChatContent`。
// 一 bot 恒一条线程：没有「新对话」/ 重答 UI（服务端忽略 clear / regenerate 帧）。
// 空对话给头像 + 起手提示；确认卡在 web 直接确认（ADR-0197 §2）。**不出现任何交易类动作**（M1 只读）。
import { Suspense, useRef, useState } from "react";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import type { UIMessage } from "ai";
import { ArrowDown } from "lucide-react";

import { approvalAuthorityOf, approvalIndexOf, type SkillRef } from "@sigla/agent-tooling";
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
  type BotChat,
  type BotOwnerSession,
  type BotView,
  type ChatAttachment,
} from "@sigla/bot";
import {
  allowedLinksOf,
  BOT_QUICK_REACTIONS,
  BotApiError,
  botReplyDraftOf,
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
  chatTimeMarksOf,
  EMPTY_COMPOSER_DOC,
  plainTextOf,
  richTextEntitiesOf,
  trimComposerDoc,
  type ChatAction,
  type ChatMessageView,
  type ComposerDoc,
  type ComposerTrigger,
} from "@sigla/chat-kernel";
import { useConnectionDraftSideFrame } from "@sigla/connectors";
import { useExecutionTargetThreadState, useUploadComputerFile } from "@sigla/execution-target";
import {
  COMPUTER_ARTIFACT_MAX_BYTES,
  computerAllowanceNotice,
  EXECUTION_TARGET_SIDE_FRAMES,
  threadUsesComputer,
} from "@sigla/execution-target/shell";
import { useChecksUnavailable, useWebhookNotices, type ProposedRoutine } from "@sigla/routines";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { useBotSkills, useBotSkillWritesEnabled } from "@sigla/skills";
import { useExecutionApprovalAnswer } from "@sigla/trade-execution";
import { cn } from "@sigla/uikit";
import { confirm } from "@sigla/uikit/ui/alert-dialog";
import { Button } from "@sigla/uikit/ui/button";
import { Spinner } from "@sigla/uikit/ui/spinner";
import { submitToast } from "@sigla/uikit/ui/submit-toast";
import {
  ChatCardRegistryProvider,
  ChatSurface,
  Composer,
  ComposerInput,
  DateDivider,
  InlineEditor,
  MessageRow,
  ReplyPreview,
  TriggerPicker,
  type ComposerInputHandle,
  type ComposerUpload,
  type TriggerPickerOption,
} from "@sigla/widgets/chat";

import { ThreadList } from "../../chat/ThreadList";
import { ThreadSkeleton } from "../../chat/ThreadSkeleton";
import { BotAvatar } from "../BotAvatar";
import { useChatResumesPlaceholder } from "./allowanceCopy";
import { AllowanceExhaustedNotice } from "./AllowanceExhaustedNotice";
import { botCardRegistryOf } from "./botCardRegistry";
import {
  botChatContentOf,
  type BotChatContent,
  type BotChatContentContext,
} from "./botChatContent";
import { ApprovalSessionContext } from "./cards/approvalSession";
import { BotComputerStatusLine } from "./cards/BotComputerExecCard";
import { useChatRejectMessage } from "./chatCopy";
import { ComputerAllowanceNotice } from "./ComputerAllowanceNotice";
import { HostedBusyNotice } from "./HostedBusyNotice";
import { KeyInvalidNotice } from "./KeyInvalidNotice";
import type { ProposalAnswering } from "./proposalAnswering";
import { RoutinesPausedNotice } from "./RoutinesPausedNotice";
import { useMemoryUndo } from "./useMemoryUndo";
import { useSkillTriggerOptions } from "./useSkillTriggerOptions";
import { useSkillWriteUndo } from "./useSkillWriteUndo";
import { WebhookDayNotice } from "./WebhookDayNotice";

const DEMAND = ACTIVE_MARKET_DATA_DEMAND;

interface ThreadProps {
  readonly session: BotOwnerSession;
  readonly bot: BotView;
  readonly initialDraft?: string;
  /** 连上且可发时自动发出 `initialDraft` 一次（登录后补发，SIGLA-1952）。 */
  readonly autoSendDraft?: boolean;
  /** 「Edit first」：打开编辑弹层，预填这张提案；`approvalId` = 保存时要批准的那张卡（SIGLA-1841）。 */
  readonly onEditRoutine: (routine: ProposedRoutine, approvalId: string) => void;
  /** 交易页下单栏 Bot tab（SIGLA-1816）：窄栏排版，去掉 720 居中容器。 */
  readonly compact?: boolean;
  /** 随下一条用户消息发出的页面上下文（只领域 ID）。 */
  readonly attachments?: readonly ChatAttachment[];
  /** 输入框上方的上下文 chip 行。 */
  readonly chips?: React.ReactNode;
  /** 一条带 / 不带附件的消息发出后（让宿主清掉一次性附件）。 */
  readonly onSent?: () => void;
  /** 侧栏窄列（SIGLA-2264）：错误卡的「Open your computers」就地压栈到 Where bots run；不传 = 去 Bot 设置。 */
  readonly onOpenComputers?: () => void;
  /** 回执「Generate address」（ADR-0305 §10）：打开该 Routine 的设置；不传 = 不出按钮。 */
  readonly onOpenRoutine?: (routineId: string) => void;
}

export function BotThread(props: ThreadProps) {
  // 连接身份与代号留在 Suspense 边界外（理由见 `useConnectionGeneration`）；
  // web 的前后台信号由注入的 `runtime.visibility` 给，没有屏焦点的等价概念，不传 screen。
  const connection = useConnectionGeneration();
  // 各能力的旁路帧（执行端实时输出 / 状态 / 桌面确认；连接草稿结论推送），交给核心的线程同步
  const connectionDraftFrame = useConnectionDraftSideFrame(props.session);
  const queryClient = useQueryClient();
  // 首张 WS 票据到手前 useAgent 挂起（异步 query 走 `use()`）：只挂起连接器，线程照常渲染
  return (
    <>
      <Suspense fallback={null}>
        <ThreadSyncProvider
          session={props.session}
          botId={props.bot.botId}
          demand={DEMAND}
          connection={connection}
          sideFrames={[...EXECUTION_TARGET_SIDE_FRAMES, connectionDraftFrame]}
          onTurnSettled={() => {
            // routine Run 收尾时检查状态也可能变了（按前缀失效）；确认卡批准后的刷新在 `useAnswerApproval`
            void queryClient.invalidateQueries({ queryKey: ["bot-profile"] });
            void queryClient.invalidateQueries({ queryKey: ["bot-routines"] });
            // Inspector 的 Run 列表（`useBotRuns`）跟着这一轮刷新
            void queryClient.invalidateQueries({ queryKey: ["bot-runs"] });
            // 托管模式每次模型调用都扣额度：耗尽卡 / 输入框锁跟着这一轮刷新
            void queryClient.invalidateQueries({ queryKey: ["bot-model-access"] });
          }}
        />
      </Suspense>
      <BotThreadBody {...props} />
    </>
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

/** 发一条用户消息（输入框 / 起手提示共用）：在途、未连上或空文本不发。返回是否发出。 */
function sendMessage(
  chat: BotChat,
  text: string,
  attachments?: readonly ChatAttachment[],
  skillMentions?: readonly SkillRef[],
  replyTo?: ChatMessageView | null,
): boolean {
  if (text === "" || chat.busy || !chat.ready) return false;
  chat.send(
    text,
    attachments,
    skillMentions,
    replyTo === null || replyTo === undefined ? undefined : botReplyDraftOf(replyTo),
  );
  return true;
}

function BotThreadBody({
  session,
  bot,
  initialDraft,
  autoSendDraft = false,
  onEditRoutine,
  compact = false,
  attachments,
  chips,
  onSent,
  onOpenComputers,
  onOpenRoutine,
}: ThreadProps) {
  const { botId } = bot;
  const { t, i18n } = useLingui();
  const navigate = useNavigate();
  const { locale } = useParams({ from: "/$locale" });
  const chat = useBotChat(session, botId);
  const side = useExecutionTargetThreadState(chat.thread);
  const uploadFile = useUploadComputerFile(session, botId);
  const [upload, setUpload] = useState<ComposerUpload | null>(null);
  // 回复某条消息（SIG-250）：输入栏上方出「正在回复」条，发送时随帧带上目标 id。
  const [replyTo, setReplyTo] = useState<ChatMessageView | null>(null);
  // 编辑 / 撤回自己的消息（SIG-256）：原位编辑用统一界面的 InlineEditor，撤回先确认。
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editError, setEditError] = useState<{ id: string; code: string } | null>(null);
  const actionNowMs = useChatActionClock();
  // 统一输入框（ADR-0365 §9，SIG-249）：正文 + skill entity，`/查询` 只是普通文字，选中后落成 entity。
  const [doc, setDoc] = useState<ComposerDoc>(() => ({ text: initialDraft ?? "", entities: [] }));
  const [trigger, setTrigger] = useState<ComposerTrigger | null>(null);
  const composerRef = useRef<ComposerInputHandle>(null);
  const plain = doc.text;
  const pickedSkillIds = doc.entities.flatMap((entity) =>
    entity.kind === "skill" ? [entity.skillId] : [],
  );
  const skillPicker = useSkillTriggerOptions({
    session,
    botId,
    query: trigger?.char === "/" ? trigger.query : "",
    pickedSkillIds,
  });
  const pickSkill = (option: TriggerPickerOption) => {
    const skill = skillPicker.candidates.find((candidate) => candidate.name === option.id);
    if (skill === undefined) return;
    if (
      composerRef.current?.insert({
        kind: "skill",
        text: `/${skill.name}`,
        ref: skill.skillId,
        skillVersion: skill.version,
      }) !== false
    )
      composerRef.current?.focus();
  };
  /** 移除 / 换文件后，旧的异步上传回执不能再把 chip 装回来。 */
  const uploadToken = useRef(0);
  const proposalAnswerError = useProposalAnswerError();
  const answer = useAnswerApproval(session, botId, useExecutionApprovalAnswer(session));
  const answering: ProposalAnswering = {
    approvalId: answer.isPending ? (answer.variables?.approvalId ?? null) : null,
    approved: answer.variables?.approved ?? false,
    errorFor: answer.isError ? (answer.variables?.approvalId ?? null) : null,
    error: proposalAnswerError(answer.error),
    onAnswer: (approvalId, approved, fields, autoOwn, catalogDescription) =>
      answer.mutate({
        approvalId,
        approved,
        authority: approvalAuthorityOf(approvalIndexOf(chat.messages), approvalId),
        ...(fields === undefined ? {} : { fields }),
        ...(autoOwn === true ? { autoOwn } : {}),
        ...(catalogDescription === undefined ? {} : { catalogDescription }),
      }),
  };
  // 记忆行判「已被改过」要现在的画像；撤销后线程里的回执推送把那一行变成「已撤销」
  const profile = useBotProfile(session, DEMAND);
  const memoryUndo = useMemoryUndo(session);
  // 自写 skill 回执行判「已被改过」要现在的库（SIGLA-2489）；撤销后同样靠回执推送换成「已撤销」
  const skills = useBotSkills(session, DEMAND);
  const skillUndo = useSkillWriteUndo(session);
  // 消息菜单「Save as skill」（ADR-0307 §8）：固定措辞预填进输入框、所有者点发送（等同亲口说）；开关关着不出这一项
  const skillWrites = useBotSkillWritesEnabled(session, DEMAND);
  const checksUnavailable = useChecksUnavailable(session, botId, DEMAND);
  const webhookNotices = useWebhookNotices(session, botId, DEMAND);
  const modelAccess = useBotModelAccess(session, DEMAND);
  const inputBlock = chatInputBlock(
    modelAccess.data,
    ownerKeyFailures(useBotAccess(session, DEMAND)),
    chat.rejectReason,
  );
  const computerNotice = computerAllowanceNotice(modelAccess.data);
  const resumesPlaceholder = useChatResumesPlaceholder();
  const { messages, syncState } = chat;
  const last = messages.at(-1);

  // 卡片解码只读这些派生结果；拼装缓存在一次渲染内按消息 id 去重（part / 前后缀共用一份）。
  const contentContext: BotChatContentContext = {
    approvals: approvalIndexOf(messages),
    profile: profileMemorySnapshotOf(profile),
    skills: skills.data,
    computerTails: side.computerTails,
    computerStarting: side.computerStatus === "starting",
    desktopConfirmations: side.desktopConfirmations,
  };
  const contentCache = new Map<string, BotChatContent>();
  const contentOf = (message: UIMessage): BotChatContent => {
    const cached = contentCache.get(message.id);
    if (cached !== undefined) return cached;
    const content = botChatContentOf(message, contentContext);
    contentCache.set(message.id, content);
    return content;
  };
  const view: BotChatViewBase = {
    selfId: session.userId,
    nowMs: actionNowMs,
    canSaveAsSkill: skillWrites.data === true,
    partCardsOf: (message) => contentOf(message).partCards,
    leadingCardsOf: (message) => contentOf(message).leading,
    trailingCardsOf: (message) => contentOf(message).trailing,
    allowedLinksOf: (message) => allowedLinksOf(webSourcesOf(message)),
  };
  const thread = botThreadModelOf(chat, view);
  const items = thread.items;

  const scrollRef = useRef<HTMLDivElement>(null);
  // 路由的滚动恢复按 CSS 选择器记各滚动容器的位置，并把上一页的位置带到下一页同一选择器的元素上——会在落点之后把
  // 别的 bot 的 scrollTop 套过来。每次挂载一个新 id 让它永远对不上：线程的落点只认 `useThreadFollow`（阅读锚点）。
  const [restorationId] = useState(() => crypto.randomUUID());
  // 离开底部时显示「回到最新」；跟随判定在 `useThreadFollow`，这里只驱动按钮显隐
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  // 时间分隔的「今天 / 昨天」以挂载时刻为准（跨午夜不重算，会话重进即更新）。
  const [screenNowMs] = useState(() => Date.now());
  const timeMarks = new Map(chatTimeMarksOf(items).map((mark) => [mark.messageId, mark]));

  const awaitingReply = chat.busy && last?.role === "user";
  const pickUpload = (file: File) => {
    const token = uploadToken.current + 1;
    uploadToken.current = token;
    uploadFile.reset();
    if (file.size > COMPUTER_ARTIFACT_MAX_BYTES) {
      setUpload({
        fileName: file.name,
        sizeBytes: file.size,
        path: null,
        state: "too_large",
      });
      return;
    }
    setUpload({ fileName: file.name, sizeBytes: file.size, path: null, state: "uploading" });
    uploadFile.mutate(
      { name: file.name, body: file },
      {
        onSuccess: (receipt) => {
          if (uploadToken.current !== token) return;
          setUpload({
            fileName: file.name,
            sizeBytes: file.size,
            path: receipt.path,
            state: "ready",
          });
        },
        onError: () => {
          if (uploadToken.current !== token) return;
          setUpload({ fileName: file.name, sizeBytes: file.size, path: null, state: "failed" });
        },
      },
    );
  };
  const removeUpload = () => {
    uploadToken.current += 1;
    uploadFile.reset();
    setUpload(null);
  };
  const post = (textOverride?: string) => {
    const path = upload?.state === "ready" ? upload.path : null;
    const trimmed = trimComposerDoc(
      textOverride === undefined ? doc : { text: textOverride, entities: [] },
    );
    const text = trimmed.text;
    const outbound =
      path === null ? text : text === "" ? `Uploaded to ${path}` : `${text}\n\nUploaded to ${path}`;
    const sourceEntities = textOverride === undefined ? doc.entities : [];
    const mentions = sourceEntities.flatMap((entity) =>
      entity.kind === "skill" && entity.version !== undefined
        ? [{ skillId: entity.skillId, version: entity.version }]
        : [],
    );
    const sent = sendMessage(
      chat,
      outbound,
      attachments,
      mentions.length === 0 ? undefined : mentions,
      replyTo,
    );
    if (sent) {
      setDoc(EMPTY_COMPOSER_DOC);
      setTrigger(null);
      setReplyTo(null);
      onSent?.();
      removeUpload();
    }
    return sent;
  };
  const column = compact ? "w-full" : "mx-auto w-full max-w-[720px]";
  const autoSend = useAutoSendDraft({
    draft: initialDraft,
    enabled: autoSendDraft,
    accessKnown: modelAccess.data !== undefined,
    blocked: inputBlock !== null,
    ready: chat.ready,
    busy: chat.busy,
    post,
  });
  // 自动发送 / 换草稿会换 composerKey：输入框内容跟着换（编辑器是受控 doc）。
  const [seenAutoDraft, setSeenAutoDraft] = useState(autoSend.composerDraft);
  if (autoSend.composerDraft !== undefined && autoSend.composerDraft !== seenAutoDraft) {
    setSeenAutoDraft(autoSend.composerDraft);
    setDoc({ text: autoSend.composerDraft, entities: [] });
  }

  const jumpToLatest = () => {
    const el = scrollRef.current;
    if (el === null) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };
  const saveAsSkill =
    skillWrites.data === true
      ? () => {
          const text = t`Save how you did this as a skill, so you do it the same way next time.`;
          setDoc({ text, entities: [] });
        }
      : undefined;
  const saveEdit = (message: ChatMessageView, draft: ComposerDoc) => {
    void thread.edit(message.id, draft).then((error) => {
      // 保存回来时用户可能已改去编辑别的消息：错误按消息 id 记，只关仍在编辑的这一条。
      setEditError(error === null ? null : { id: message.id, code: error });
      if (error === null) setEditingId((current) => (current === message.id ? null : current));
    });
  };
  const removeMessage = async (message: ChatMessageView) => {
    const ok = await confirm({
      title: t`Unsend this message?`,
      description: t`It’s removed for everyone in this chat.`,
      confirmText: t`Unsend`,
      confirmProps: { variant: "destructive" },
    });
    if (!ok) return;
    await submitToast({
      loading: t`Unsending…`,
      run: () => thread.remove(message.id),
      resolve: (error) =>
        error === null
          ? { tone: "success", message: t`Message unsent.` }
          : { tone: "error", message: threadRemoveErrorMessage(i18n, error) },
    });
  };
  const runAction = (message: ChatMessageView, action: ChatAction) => {
    if (action === "copy") {
      const text = chatTextOf(message);
      if (text !== null) void navigator.clipboard.writeText(plainTextOf(text));
    } else if (action === "reply") {
      setReplyTo(message);
      composerRef.current?.focus();
    } else if (action === "edit") {
      setEditError(null);
      setEditingId(message.id);
    } else if (action === "remove") {
      void removeMessage(message);
    } else if (action === "save-skill") {
      saveAsSkill?.();
    }
  };

  const replyText = replyTo === null ? null : chatTextOf(replyTo);
  const registry = botCardRegistryOf({
    session,
    botId,
    botName: bot.name,
    ownerId: session.userId,
    answering,
    memoryUndo,
    skillUndo,
    onStopComputer: () => chat.stop(),
    onEditRoutine,
    ...(onOpenComputers === undefined ? {} : { onOpenComputers }),
    ...(onOpenRoutine === undefined ? {} : { onOpenRoutine }),
  });

  const renderMessage = (message: ChatMessageView) => {
    const mine = message.author.kind === "human" && message.author.id === session.userId;
    const text = chatTextOf(message);
    return (
      <MessageRow
        message={message}
        mine={mine}
        actions={thread.actionsOf(message)}
        quickReactions={BOT_QUICK_REACTIONS}
        onAction={(action) => runAction(message, action)}
        onReact={(emoji) => void thread.react(message.id, emoji)}
        editor={
          editingId !== message.id ? undefined : (
            <InlineEditor
              initialDoc={
                text === null
                  ? EMPTY_COMPOSER_DOC
                  : { text: plainTextOf(text), entities: richTextEntitiesOf(text) }
              }
              mine={mine}
              error={
                editError?.id === message.id ? (
                  <p data-testid="bot-message-edit-error" className="text-caption text-destructive">
                    {threadEditErrorMessage(i18n, editError.code)}
                  </p>
                ) : undefined
              }
              onCancel={() => setEditingId(null)}
              onSave={(draft) => saveEdit(message, draft)}
            />
          )
        }
        textVariant={message.author.kind === "bot" ? "plain" : "bubble"}
        onOpenEntity={(entity) => {
          if (entity.kind !== "link") return;
          void navigate({ to: "/$locale/link", params: { locale }, search: { url: entity.href } });
        }}
      />
    );
  };

  // 输入区在滚动容器内 sticky 贴底（SIGLA-1846）：滚动条满高，内容滚到输入框下方经上沿渐隐淡出。
  // 输入框从第一帧就是真的（可打字）；WS 没连上时只把发送置灰。
  return (
    <ApprovalSessionContext value={session}>
      <ChatCardRegistryProvider registry={registry}>
        <ChatSurface
          scrollRef={scrollRef}
          column={column}
          testId="bot-thread"
          scrollRestorationId={restorationId}
          footerPadding={compact ? "px-3" : "px-6"}
          overlay={
            awayFromLatest ? (
              <Button
                type="button"
                size="regular"
                iconOnly
                variant="secondary"
                radius="full"
                aria-label={t`Jump to latest`}
                data-testid="bot-jump-to-latest"
                className="shadow-overlay pointer-events-auto absolute -top-3 left-1/2 -translate-x-1/2"
                onClick={jumpToLatest}
              >
                <ArrowDown />
              </Button>
            ) : null
          }
          footer={
            <>
              {checksUnavailable && (
                <Notice testId="bot-checks-unavailable" tone="warning">
                  {t`Checks are temporarily unavailable. Your routines will retry automatically.`}
                </Notice>
              )}
              {webhookNotices.map((notice) => (
                <WebhookDayNotice
                  key={notice.routineId}
                  notice={notice}
                  onOpenRoutine={onOpenRoutine}
                />
              ))}
              {inputBlock?.kind === "key" ? (
                <KeyInvalidNotice session={session} block={inputBlock} />
              ) : inputBlock?.kind === "allowance" ? (
                <AllowanceExhaustedNotice resetsAt={inputBlock.resetsAt} />
              ) : inputBlock?.kind === "busy" ? (
                <HostedBusyNotice />
              ) : (
                <>
                  {computerNotice !== null && (
                    <ComputerAllowanceNotice resetsAt={computerNotice.resetsAt} />
                  )}
                  {modelAccess.data?.usage.routinesPausedUntil != null && (
                    <RoutinesPausedNotice until={modelAccess.data.usage.routinesPausedUntil} />
                  )}
                  <ThreadNotice chat={chat} />
                </>
              )}
              <Composer
                key={autoSend.composerKey}
                name={bot.name}
                busy={chat.busy}
                ready={chat.ready}
                lockedPlaceholder={
                  inputBlock === null
                    ? null
                    : inputBlock.kind === "key"
                      ? t`Your API key needs attention`
                      : inputBlock.kind === "busy"
                        ? t`Your bot is busy`
                        : resumesPlaceholder(inputBlock.resetsAt)
                }
                {...(autoSend.composerDraft === undefined
                  ? {}
                  : { initialDraft: autoSend.composerDraft })}
                chips={
                  <>
                    {chips}
                    {replyTo !== null && (
                      <ReplyPreview
                        authorName={
                          replyTo.author.kind === "bot" ? bot.name : t({ message: "You" })
                        }
                        excerpt={replyText === null ? null : plainTextOf(replyText)}
                        onCancel={() => setReplyTo(null)}
                      />
                    )}
                    {trigger?.char === "/" && inputBlock === null && (
                      <TriggerPicker
                        testID="skill-mention-picker"
                        title={t`Skills`}
                        options={skillPicker.options}
                        loading={skillPicker.loading}
                        emptyText={t`No skills match. Your bot can only use enabled skills that are visible to it.`}
                        footer={
                          <>
                            {pickedSkillIds.length >= 3 && (
                              <span className="text-caption text-muted-foreground">
                                {t`Up to 3 skills per message.`}
                              </span>
                            )}
                            {skillPicker.hasUnmet && (
                              <Link
                                to="/$locale/bot/connections"
                                params={{ locale }}
                                className="text-foreground text-label underline"
                              >
                                {t`Open connections`}
                              </Link>
                            )}
                          </>
                        }
                        onPick={pickSkill}
                      />
                    )}
                  </>
                }
                draft={plain}
                editor={
                  <ComposerInput
                    ref={composerRef}
                    doc={doc}
                    onChangeDoc={setDoc}
                    onTriggerChange={setTrigger}
                    onSubmit={() => post()}
                    placeholder={i18n._(msg({ message: `Message ${ph({ name: bot.name })}` }))}
                    ariaLabel={i18n._(msg({ message: `Message ${ph({ name: bot.name })}` }))}
                    disabled={inputBlock !== null}
                    testID="bot-composer-input"
                  />
                }
                onDraftChange={(next) => {
                  if (next === "") setDoc(EMPTY_COMPOSER_DOC);
                }}
                upload={upload}
                onPickUpload={pickUpload}
                onRemoveUpload={removeUpload}
                allowEmptySend={upload?.state === "ready"}
                onSend={post}
                onStop={chat.stop}
              />
            </>
          }
        >
          {chat.isEmpty ? (
            <div
              className={cn(column, "flex flex-1 flex-col", compact ? "px-3 py-4" : "px-6 py-6")}
            >
              <ThreadEmpty bot={bot} compact={compact} onSend={post} />
            </div>
          ) : items.length === 0 ? (
            // 同步中、还没有任何内容（没有副本的首次进入）：骨架，不判空线程；占位撑开，输入区照常贴底
            <>
              <ThreadSkeleton column={column} compact={compact} />
              <div className="flex-1" />
            </>
          ) : (
            <ThreadList<ChatMessageView, string | null>
              scrollRef={scrollRef}
              conversationId={botId}
              messages={items}
              syncState={syncState}
              readBoundary={thread.readBoundary}
              unreadRule={thread.unreadRule}
              readingAnchor={chat.readingAnchor}
              saveReadingAnchor={chat.saveReadingAnchor}
              hasOlder={thread.hasOlder}
              loadingOlder={thread.loadingOlder}
              loadOlder={thread.loadOlder}
              compact={compact}
              column={column}
              renderLeading={(message) => {
                const mark = timeMarks.get(message.id);
                return mark === undefined ? null : <DateDivider mark={mark} now={screenNowMs} />;
              }}
              renderMessage={renderMessage}
              tail={
                awaitingReply ? (
                  <Spinner
                    className="text-muted-foreground size-4"
                    aria-label={t`Bot is replying`}
                  />
                ) : (
                  // 云电脑待机（SIGLA-2199）：用过云电脑的线程末尾一行灰字，不当错误；下次 bot 用到时自动唤醒
                  side.computerStatus === "standby" &&
                  threadUsesComputer(messages) && <BotComputerStatusLine status="idle" />
                )
              }
              onAwayChange={setAwayFromLatest}
            />
          )}
        </ChatSurface>
      </ChatCardRegistryProvider>
    </ApprovalSessionContext>
  );
}

function Notice({
  testId,
  tone,
  children,
}: {
  testId: string;
  tone: "warning" | "error";
  children: React.ReactNode;
}) {
  return (
    <div
      role="alert"
      data-testid={testId}
      className={cn(
        "bg-card border-border rounded-container text-body flex flex-wrap items-center gap-3 border px-4 py-3 leading-5",
        tone === "warning" ? "text-warning" : "text-destructive",
      )}
    >
      {children}
    </div>
  );
}

function ThreadNotice({ chat }: { chat: BotChat }) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const rejectMessage = useChatRejectMessage();
  if (chat.rejectReason !== null) {
    // 存储已满（ADR-0328 §4）不是模型设置能修的：只给文案，不给按钮
    const fixable =
      chat.rejectReason !== "service_unavailable" && chat.rejectReason !== "owner_storage_full";
    return (
      <Notice testId="bot-chat-rejected" tone="warning">
        <span className="flex-1">{rejectMessage(chat.rejectReason)}</span>
        {fixable && (
          <Button asChild size="small" variant="outline">
            <Link to="/$locale/bot/settings" params={{ locale }}>
              {t`Bot settings`}
            </Link>
          </Button>
        )}
      </Notice>
    );
  }
  if (chat.disconnected)
    return (
      <Notice testId="bot-chat-disconnected" tone="error">
        <span className="flex-1">{t`Lost connection to your bot.`}</span>
        <Button type="button" size="small" variant="outline" onClick={chat.reconnect}>
          {t`Reconnect`}
        </Button>
      </Notice>
    );
  if (chat.failed)
    return (
      <Notice testId="bot-chat-failed" tone="error">
        {t`The reply didn’t finish. See run details for the reason.`}
      </Notice>
    );
  return null;
}

/** 空对话：头像 + 一句起手提示（点一下即发）。 */
function ThreadEmpty({
  bot,
  compact,
  onSend,
}: {
  bot: BotView;
  compact: boolean;
  onSend: (text: string) => boolean;
}) {
  const { t } = useLingui();
  const [starters] = useState(() => [
    t`Brief me every morning at 8`,
    t`Warn me when margin gets tight`,
    t`Watch HYPE funding for me`,
  ]);
  return (
    <div
      className={cn("flex flex-col items-center gap-3 text-center", compact ? "py-4" : "py-16")}
      data-testid="bot-thread-empty"
    >
      <BotAvatar avatar={bot.avatar} size={compact ? 40 : 64} />
      <h2 className="text-title-lg leading-6 font-semibold">{bot.name}</h2>
      {/* 窄栏（交易页 Bot tab）高度有限：只留头像 + 名字 + 起手提示 */}
      {!compact && (
        <p className="text-muted-foreground text-body max-w-sm leading-5">
          {t`What should I do for you? Say it in your own words — I’ll set up the checks and the schedule.`}
        </p>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        {starters.map((text) => (
          <Button
            key={text}
            type="button"
            size="small"
            variant="outline"
            radius="full"
            onClick={() => onSend(text)}
          >
            {text}
          </Button>
        ))}
      </div>
    </div>
  );
}
