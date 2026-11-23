// 群频道消息流 + 输入栏（SIGLA-2289 曳光弹；SIG-245 迁统一界面）：消息只认 `@sigla/chat-kernel` 的统一视图
// （`group.thread`），由 `@sigla/widgets/chat` 渲染；可做的操作由 social 的 `actionsOf` 按角色 / 时限算好。
// 频道条、置顶条、处置 / 防突袭横幅、输入区锁、访客门继续由群页自己装配（ChatSurface 的 header / banner / footer 插槽）。
// 群专属的块经插槽注入：分享卡（`CardSlot`）、图片、@ 选人、发送被拒的 Not sent 行、staff 置顶 / 处置菜单、系统消息。
// 消息层照稿还原（SIGLA-2331，`web-group-*` 稿）：置顶条 + 列表、处置 / 防突袭横幅、墓碑两种文案、
// 被回复已删、staff 动作收进 ⋯ 菜单（访客只有举报）、输入区锁（归档 / 禁言倒计时 / 撤权）。
// 访客与门（SIGLA-2335，`web-group-guest` / `web-group-gates` 稿）：群标识红色警示 + 加入前确认、加入条（未登录 /
// 没设用户名 / Join）、社区规则门只换输入区、申诉弹窗、举报结果 / 申诉成立的系统通知横幅、Not sent 行的 Join group。
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from "react";
import { ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { useNavigate, useParams } from "@tanstack/react-router";
import { AtSign, Clock, Hash, Lock, Megaphone, MinusCircle, Pin, PinOff } from "lucide-react";

import {
  chatTextOf,
  chatTimeMarksOf,
  EMPTY_COMPOSER_DOC,
  plainTextOf,
  richTextEntitiesOf,
  richTextFromPlain,
  trimComposerDoc,
  type ChatAction,
  type ChatMessageView,
  type ComposerDoc,
  type ComposerTrigger,
} from "@sigla/chat-kernel";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import {
  useDmPeerProfiles,
  useGroupAppeals,
  useGroupChannelBar,
  useGroupMentionJump,
  useGroupSpeakerBadges,
  useGroupThreadStatus,
  useSystemNotifications,
  type GroupActionError,
  type GroupChannelGlyph,
  type GroupChannelTab,
  type GroupChatMessageView,
  type GroupConversation,
  type GroupInboxMentionView,
  type GroupMessageActionError,
  type GroupNoticeBanner,
  type GroupPinView,
  type GroupPositionBadge,
  type GroupRole,
  type ReportReason,
} from "@sigla/social";
import {
  formatGroupRetryCountdown,
  GROUP_QUICK_REACTIONS,
  groupCanMentionAll,
  groupChannelReadOnly,
  groupFlagOf,
  groupMentionCandidateIds,
  groupMentionCandidateMatches,
  groupRejectionHidesBody,
  groupSystemBannersOf,
} from "@sigla/social/shell";
import { cn } from "@sigla/uikit";
import { Button } from "@sigla/uikit/ui/button";
import { toast } from "@sigla/uikit/ui/sonner";
import { Tabs, TabsList, TabsTrigger } from "@sigla/uikit/ui/tabs";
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
  type TriggerPickerOption,
} from "@sigla/widgets/chat";

import { ThreadList } from "@/platform/chat/ThreadList";
import type { ThreadScrollRequest } from "@/platform/chat/threadScroll";
import { ThreadSkeleton } from "@/platform/chat/ThreadSkeleton";
import { useDmPeer } from "@/platform/social/useDmPeer";
import { publicUserSource } from "@/platform/users/publicUserSource";

import { CashtagTriggerPicker } from "../CashtagTriggerPicker";
import { DmAttachments } from "../DmAttachments";
import { SOCIAL_CARD_REGISTRY } from "../dmCardRegistry";
import { DmConfirmDialog } from "../DmConfirmDialog";
import {
  DmAttachImageButton,
  DmImageDraftNotice,
  DmPendingImages,
  useDmImageDraft,
} from "../DmImageDraft";
import { DmReportDialog } from "../DmReportDialog";
import { DmTermsGate } from "../DmTermsGate";
import { useChatCashtagNavigation } from "../useChatCashtagNavigation";
import { GroupAppealDialog } from "./GroupAppealDialog";
import { GROUP_COLUMN } from "./groupLayout";
import { GroupPinBar } from "./GroupPinBar";
import { GroupSendRejection } from "./GroupSendRejection";
import { GroupThreadBanners } from "./GroupThreadBanners";

/** 服务端拒绝码 → 就地提示（时限 / 权限 / 表情上限）。 */
function useGroupActionErrors() {
  const { t } = useLingui();
  const report = (error: GroupMessageActionError | null): GroupMessageActionError | null => {
    if (error === null) return null;
    if (error === "EDIT_WINDOW_CLOSED")
      toast.error(t`Messages can only be edited in the first 15 minutes.`);
    else if (error === "NOT_SENDER") toast.error(t`You can only change your own messages.`);
    else if (error === "MESSAGE_NOT_FOUND") toast.error(t`This message is no longer available.`);
    else if (error === "REACTION_LIMIT")
      toast.error(t`This message already has the maximum number of reactions.`);
    else if (error === "FORBIDDEN") toast.error(t`Only moderators can pin messages.`);
    else if (error === "PIN_LIMIT") toast.error(t`This channel already has 50 pinned messages.`);
    else if (error === "GROUP_ARCHIVED") toast.error(t`This group is archived and read-only.`);
    else if (error === "MESSAGE_ARCHIVED")
      toast.error(t`Messages older than 3 days are read-only.`);
    else toast.error(t`Couldn’t update the message. Try again.`);
    return error;
  };
  return report;
}

export function GroupThread({
  selfId,
  group,
  joinError,
  mentions,
  onJoin,
  blockedIds = new Set(),
  onReport,
  onReportUser,
  signedOut = false,
  onOpenSettings,
}: {
  readonly selfId: string;
  readonly group: GroupConversation;
  readonly joinError: string | null;
  /** 本人收件箱里这个群还没读到的提及（SIGLA-2293）：「跳到下一条 @」按它走。 */
  readonly mentions: readonly GroupInboxMentionView[];
  readonly onJoin: () => void;
  /** 我屏蔽的用户（SIGLA-2306）：他们在群里的消息折叠为「已屏蔽的用户」，可点开。 */
  readonly blockedIds?: ReadonlySet<string>;
  /** 举报一条群消息（SIGLA-2306）；由群页持有弹窗。 */
  readonly onReport?: (message: ChatMessageView) => void;
  /** 举报这条消息的作者（群内用户举报）。 */
  readonly onReportUser?: (message: ChatMessageView) => void;
  /** 未登录访客（SIGLA-2297）：底部给「登录后加入」，不是「加入」。 */
  readonly signedOut?: boolean;
  /** 防突袭 staff 横幅的 Review：打开群设置（SIGLA-2331）。 */
  readonly onOpenSettings?: () => void;
}) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const appeals = useGroupAppeals(selfId, !signedOut);
  const [appealBanner, setAppealBanner] = useState<GroupNoticeBanner | null>(null);
  // 举报结果 / 申诉成立走 Sigla 系统通知通道；本群未读的在群页挂一条，关掉 = 标已读。
  const notifications = useSystemNotifications(signedOut ? null : selfId, !signedOut);
  const systemBanners = groupSystemBannersOf(
    notifications.notifications,
    group.group?.groupId ?? "",
  );
  const navigate = useNavigate();
  const cashtag = useChatCashtagNavigation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const thread = group.thread;
  const items = thread.items;
  const name = group.group?.name ?? "";
  const connecting = group.live !== "live" && items.length === 0;
  // 时间分隔的「今天 / 昨天」以挂载时刻为准（跨午夜不重算，会话重进即更新）。
  const [nowMs] = useState(() => Date.now());
  const [replyTarget, setReplyTarget] = useState<ChatMessageView | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editError, setEditError] = useState<{ id: string; code: string } | null>(null);
  const [unsendTarget, setUnsendTarget] = useState<ChatMessageView | null>(null);
  const [unsending, setUnsending] = useState(false);
  const [scrollTo, setScrollTo] = useState<ThreadScrollRequest | null>(null);
  const scrollNonce = useRef(0);
  const report = useGroupActionErrors();
  /** 处置拒绝码 → 就地提示（SIGLA-2305）：权限 / 归档 / 消息不存在 / 时长。 */
  const reportModeration = (error: GroupActionError | null) => {
    if (error === null) return;
    if (error === "FORBIDDEN") toast.error(t`Only moderators can do that.`);
    else if (error === "GROUP_ARCHIVED") toast.error(t`This group is archived and read-only.`);
    else if (error === "MESSAGE_NOT_FOUND") toast.error(t`This message is no longer available.`);
    else if (error === "MESSAGE_ARCHIVED")
      toast.error(t`Messages older than 3 days are read-only.`);
    else if (error === "BAD_REQUEST") toast.error(t`That moderation action isn’t valid.`);
    else toast.error(t`Couldn’t update this message. Try again.`);
  };
  // 统一输入框（ADR-0365 §9，SIG-249）：正文 + entity 区间归 `@sigla/chat-kernel`。
  const [doc, setDoc] = useState<ComposerDoc>(EMPTY_COMPOSER_DOC);
  const [trigger, setTrigger] = useState<ComposerTrigger | null>(null);
  const composerRef = useRef<ComposerInputHandle>(null);
  const setDraftText = (text: string) =>
    setDoc(text === "" ? EMPTY_COMPOSER_DOC : { text, entities: [] });
  const mentionCandidateIds = groupMentionCandidateIds(
    items.map((message) => ({ senderId: message.author.id })),
    selfId,
  );
  const mentionProfiles = useDmPeerProfiles(
    publicUserSource(),
    trigger?.char === "@" ? mentionCandidateIds : [],
  );
  const mentionOptions: readonly TriggerPickerOption[] =
    trigger?.char !== "@"
      ? []
      : [
          ...(groupCanMentionAll({ role: group.role, allowAll: group.group?.canMentionAll }) &&
          "all".startsWith(trigger.query.toLowerCase())
            ? [{ id: "all", label: "@all", hint: t`Everyone in this group` }]
            : []),
          ...mentionProfiles.flatMap((profile) => {
            const user = profile.user;
            if (user === null) return [];
            if (
              !groupMentionCandidateMatches(
                { username: user.username, displayName: user.displayName ?? null },
                trigger.query,
              )
            )
              return [];
            return [
              { id: user.username, label: `@${user.username}`, hint: user.displayName ?? "" },
            ];
          }),
        ];
  const pickMention = (option: TriggerPickerOption) => {
    const picked = mentionProfiles.find((profile) => profile.user?.username === option.id);
    if (option.id === "all") {
      if (
        composerRef.current?.insert({
          kind: "mention",
          text: "@all",
          ref: "all",
          mentionKind: "all",
        }) !== false
      )
        composerRef.current?.focus();
      return;
    }
    if (picked?.user === undefined || picked.user === null) return;
    if (
      composerRef.current?.insert({
        kind: "mention",
        text: `@${picked.user.username}`,
        ref: picked.userId,
        mentionKind: "user",
      }) !== false
    )
      composerRef.current?.focus();
  };
  const mentionJump = useGroupMentionJump(mentions, group.channelId);
  const images = useDmImageDraft(group.uploadImage, group.role !== null, group.rejectImage);
  const [revealedBlocked, setRevealedBlocked] = useState<ReadonlySet<string>>(new Set());
  const revealBlocked = (id: string) => setRevealedBlocked((current) => new Set(current).add(id));
  // 横幅与输入区锁（SIGLA-2331）：过期禁言 / 已解除撤权 / 过了申诉期的处置由内核收起。
  const status = useGroupThreadStatus(group.group, appeals.byDisposition);
  const [removeTarget, setRemoveTarget] = useState<number | null>(null);
  const flag = groupFlagOf(group.group);
  const [joinConfirmOpen, setJoinConfirmOpen] = useState(false);
  const join = () => {
    if (flag !== null && !signedOut) setJoinConfirmOpen(true);
    else onJoin();
  };
  const pinnedSeqs = new Set(group.pins.map((pin) => pin.seq));
  const timeMarks = new Map(chatTimeMarksOf(items).map((mark) => [mark.messageId, mark]));
  // 持仓徽章只为屏上可见的发言者取数（ADR-0278 §12）：行进入 / 离开视口时更新这组 userId。
  const [visibleSenderIds, setVisibleSenderIds] = useState<readonly string[]>([]);
  const badges = useGroupSpeakerBadges({
    groupId: group.group?.groupId ?? "",
    origin: group.group?.origin ?? "user",
    boundMarkets: group.group?.boundMarkets ?? [],
    senderIds: visibleSenderIds,
  });
  // 标已读由会话 store 驱动（`conversation-store` → `GroupChannelConnector.markRead`）；访客没有 store，
  // 未读分界退回「当前最大 seq」，不开已读上报。
  const lastSeq = items.reduce((max, item) => Math.max(max, item.seq ?? 0), 0);
  // 频道栏 + 逐频道未读点（SIGLA-2330）；只许 staff 发的频道对普通成员只读，输入区换成说明。
  const channelBar = useGroupChannelBar(
    signedOut ? null : { userId: selfId },
    ACTIVE_MARKET_DATA_DEMAND,
    {
      groupId: group.group?.groupId ?? "",
      banned: group.group?.banned === true,
      channels: group.channels,
      activeChannelId: group.channelId,
    },
  );
  const activeChannel = group.channels.find((channel) => channel.channelId === group.channelId);
  const readOnlyChannel = groupChannelReadOnly(group.role, activeChannel);
  const channelName = activeChannel?.name ?? "";

  const closeEditor = () => {
    setEditingId(null);
    setEditError(null);
  };
  const scrollToSeq = (seq: number) => {
    void group.jumpTo(seq).then((id) => {
      if (id === null) toast.error(t`Couldn’t find that message yet. Scroll up and try again.`);
      else {
        // 每次点击都换一个 nonce：同一目标反复点也每次都跳。
        scrollNonce.current += 1;
        setScrollTo({ id, nonce: scrollNonce.current });
      }
    });
  };
  const jumpToNextMention = () => {
    const next = mentionJump.next();
    if (next !== null) scrollToSeq(next.seq);
  };
  const jumpToPin = (pin: GroupPinView) => scrollToSeq(pin.seq);
  const togglePin = (seq: number | null) => {
    if (seq === null) return;
    const pinned = pinnedSeqs.has(seq);
    void group.pinMessage(seq, !pinned).then((error) => {
      if (report(error) === null) toast.success(pinned ? t`Message unpinned.` : t`Message pinned.`);
    });
  };
  const send = (text: string) => {
    const trimmed = trimComposerDoc({ text, entities: doc.entities });
    const sent = thread.send({
      text: trimmed.text,
      entities: trimmed.entities,
      replyToId: replyTarget?.id ?? null,
      ...(images.images.length === 0 ? {} : { attachments: images.images }),
    });
    if (sent) {
      setDoc(EMPTY_COMPOSER_DOC);
      setTrigger(null);
      images.clear();
      setReplyTarget(null);
    }
    return sent;
  };
  const runAction = (message: ChatMessageView, action: ChatAction) => {
    if (action === "reply") setReplyTarget(message);
    else if (action === "edit") {
      setEditError(null);
      setEditingId(message.id);
    } else if (action === "remove") {
      setUnsendTarget(message);
    } else if (action === "report") onReport?.(message);
    else if (action === "report-author") onReportUser?.(message);
    else if (action === "retry") thread.retry(message.id);
    else if (action === "discard") thread.discard(message.id);
  };
  const confirmUnsend = () => {
    if (unsendTarget === null) return;
    const target = unsendTarget;
    setUnsending(true);
    void thread.remove(target.id).then((error) => {
      setUnsending(false);
      if (report(error) === null) setUnsendTarget(null);
    });
  };
  const editRejected = (message: GroupChatMessageView) => {
    const text = chatTextOf(message);
    setDraftText(text === null ? "" : plainTextOf(text));
    thread.discard(message.id);
  };
  const replyExcerpt = (() => {
    if (replyTarget === null) return null;
    const text = chatTextOf(replyTarget);
    return text === null ? null : plainTextOf(text);
  })();

  const renderMessage = (message: GroupChatMessageView) => {
    if (message.systemKind !== null) {
      const text = chatTextOf(message);
      return (
        <GroupSystemNotice
          key={message.id}
          kind={message.systemKind}
          text={text === null ? null : plainTextOf(text)}
          firstToJoin={group.firstToJoin}
        />
      );
    }
    const mine = message.author.id === selfId;
    const senderId = message.author.id;
    const actions = thread.actionsOf(message);
    const hiddenBody =
      message.sendRejection !== null && groupRejectionHidesBody(message.sendRejection.code);
    // 密钥被拦：本地也不再画原文（SIGLA-2328），只留一句占位 + Not sent 行。
    const display: GroupChatMessageView = hiddenBody
      ? {
          ...message,
          content: [
            {
              type: "text",
              text: richTextFromPlain(
                t`Message hidden. It looked like a recovery phrase or private key.`,
              ),
            },
          ],
        }
      : message;
    const text = chatTextOf(message);
    return (
      <GroupMessageVisibility key={message.id} senderId={senderId} onChange={setVisibleSenderIds}>
        <GroupMessageRow
          message={message}
          mine={mine}
          badge={badges.badgeFor(senderId)}
          isBlocked={
            senderId !== selfId && blockedIds.has(senderId) && !revealedBlocked.has(message.id)
          }
          onRevealBlocked={() => revealBlocked(message.id)}
        >
          {(menu) => (
            <MessageRow
              message={display}
              mine={mine}
              actions={actions}
              quickReactions={GROUP_QUICK_REACTIONS}
              onAction={(action) => runAction(message, action)}
              onReact={(emoji) => void thread.react(message.id, emoji)}
              onOpenEntity={(entity) => {
                if (entity.kind === "link") {
                  void navigate({
                    to: "/$locale/link",
                    params: { locale },
                    search: { url: entity.href },
                  });
                  return;
                }
                cashtag.open(entity);
              }}
              isEntityOpenable={cashtag.isOpenable}
              renderAttachments={() => (
                <DmAttachments
                  conversationId={null}
                  messageId={message.seq === null ? null : message.id}
                  attachments={message.attachmentItems}
                  alignEnd={mine}
                />
              )}
              actionLabels={{
                remove: t`Delete…`,
                ...(menu.reportUserLabel === undefined
                  ? {}
                  : { reportAuthor: menu.reportUserLabel }),
              }}
              labels={{
                removed:
                  message.removed === "moderator" ? t`Removed by a moderator` : t`Message deleted`,
                replyUnavailable: t`Original message deleted`,
                ...(message.sendRejection === null ? {} : { rejected: null }),
              }}
              menuExtras={(close) => (
                <GroupMenuExtras
                  message={message}
                  actions={actions}
                  pinned={message.seq !== null && pinnedSeqs.has(message.seq)}
                  onPin={() => togglePin(message.seq)}
                  onToggleHold={() => {
                    const seq = message.seq;
                    if (seq === null) return;
                    void group
                      .moderateMessage(
                        seq,
                        message.underReview === "hidden" ? "release" : "hold",
                        "other",
                      )
                      .then(reportModeration);
                  }}
                  onRemove={() => setRemoveTarget(message.seq)}
                  close={close}
                />
              )}
              {...(editingId === message.id
                ? {
                    editor: (
                      <InlineEditor
                        initialDoc={
                          text === null
                            ? EMPTY_COMPOSER_DOC
                            : { text: plainTextOf(text), entities: richTextEntitiesOf(text) }
                        }
                        mine={mine}
                        error={
                          editError?.id !== message.id ? undefined : (
                            <p
                              data-testid="group-message-edit-error"
                              className="text-caption text-destructive"
                            >
                              {editError.code === "EDIT_WINDOW_CLOSED"
                                ? t`Messages can only be edited in the first 15 minutes.`
                                : editError.code === "SECRET_IN_MESSAGE"
                                  ? t`This message looks like a wallet secret, so it wasn’t saved.`
                                  : t`Couldn’t save. Try again.`}
                            </p>
                          )
                        }
                        onCancel={closeEditor}
                        onSave={(draft) => {
                          void thread.edit(message.id, draft).then((error) => {
                            setEditError(error === null ? null : { id: message.id, code: error });
                            if (error === null)
                              setEditingId((current) => (current === message.id ? null : current));
                          });
                        }}
                      />
                    ),
                  }
                : {})}
              footer={
                message.sendRejection === null ? null : (
                  <GroupSendRejection
                    rejection={message.sendRejection}
                    hasImages={message.attachmentItems.length > 0}
                    onRetry={() => thread.retry(message.id)}
                    onDelete={() => thread.discard(message.id)}
                    onEdit={() => editRejected(message)}
                    onJoin={join}
                  />
                )
              }
            />
          )}
        </GroupMessageRow>
      </GroupMessageVisibility>
    );
  };

  return (
    <ChatCardRegistryProvider registry={SOCIAL_CARD_REGISTRY}>
      <ChatSurface
        scrollRef={scrollRef}
        column={GROUP_COLUMN}
        testId="group-thread"
        header={
          channelBar === null ? null : (
            <GroupChannelBar
              tabs={channelBar}
              value={group.channelId ?? ""}
              onSelect={group.selectChannel}
            />
          )
        }
        banner={
          <>
            <GroupPinBar pins={group.pins} onJump={jumpToPin} />
            <GroupThreadBanners
              flag={flag}
              system={systemBanners}
              notices={status.notices}
              raid={status.raid}
              onAppeal={setAppealBanner}
              onReviewRaid={() => onOpenSettings?.()}
              onDismissSystem={(id) =>
                void notifications
                  .markRead([id])
                  .catch(() => toast.error(t`Couldn’t update notifications. Try again.`))
              }
            />
          </>
        }
        footer={
          <>
            {mentionJump.pendingCount > 0 && (
              <Button
                type="button"
                size="small"
                variant="secondary"
                radius="full"
                data-testid="group-jump-mention"
                className="self-end"
                leftIcon={<AtSign className="size-3.5" />}
                onClick={jumpToNextMention}
              >
                <Trans>Next mention · {mentionJump.pendingCount}</Trans>
              </Button>
            )}
            {replyTarget !== null && (
              <ReplyPreview
                authorName={name}
                excerpt={replyExcerpt}
                onCancel={() => setReplyTarget(null)}
              />
            )}
            {group.group?.movedToGroupId != null ? (
              <div
                data-testid="group-moved-notice"
                className="bg-fill rounded-container flex flex-wrap items-center justify-between gap-3 px-4 py-3"
              >
                <p className="text-caption text-muted-foreground">
                  {group.group.movedToName !== null && group.group.movedToName !== undefined
                    ? t({ message: `This group has moved to ${group.group.movedToName}.` })
                    : t`This group has moved to another group.`}
                </p>
                <Button
                  type="button"
                  size="small"
                  variant="secondary"
                  onClick={() =>
                    void navigate({
                      to: "/$locale/groups/$groupId",
                      params: { locale, groupId: group.group?.movedToGroupId ?? "" },
                    })
                  }
                >
                  <Trans>Open group</Trans>
                </Button>
              </div>
            ) : status.composerLock?.kind === "archived" ? (
              // 归档群常驻只读说明（SIGLA-2300 遗留，照 `web-group` 稿 lockedNote）。
              <GroupLockedNote testId="group-archived-notice">
                {t`This group is archived and read-only.`}
              </GroupLockedNote>
            ) : group.role === null ? (
              // 访客的输入区 = 加入条（照 `web-group-guest` 稿 joinBar）：未登录 → Log in；没设用户名 → Set username。
              <div
                data-testid="group-join-bar"
                className="bg-fill rounded-container flex items-center justify-between gap-3 py-3 pr-3 pl-4"
              >
                <p className="text-caption text-muted-foreground">
                  {signedOut
                    ? t`Log in to join this group.`
                    : joinError === "USERNAME_REQUIRED"
                      ? t`Set a username before joining groups.`
                      : joinError !== null
                        ? t`Couldn’t join this group. Try again.`
                        : t`Join to send messages in this group.`}
                </p>
                {joinError === "USERNAME_REQUIRED" && !signedOut ? (
                  <Button
                    type="button"
                    size="small"
                    variant="primary"
                    data-testid="group-set-username"
                    onClick={() =>
                      void navigate({
                        to: "/$locale/settings/$section",
                        params: { locale, section: "account" },
                      })
                    }
                  >
                    {t`Set username`}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="small"
                    variant="primary"
                    data-testid="group-join"
                    loading={group.membershipPending}
                    onClick={join}
                  >
                    {signedOut ? t`Log in` : t`Join`}
                  </Button>
                )}
              </div>
            ) : group.group?.termsAccepted === false ? (
              // 首次在群里发言前须同意社区规则（ADR-0282 §8）：只换掉输入区，消息照常可读。
              <DmTermsGate layout="composer" onAccept={group.acceptTerms} />
            ) : status.composerLock?.kind === "suspended" ? (
              <GroupLockedNote testId="group-suspended-notice">
                {t`Posting is unavailable on your account.`}
              </GroupLockedNote>
            ) : status.composerLock?.kind === "muted" ? (
              // 禁言中（照 `web-group-states` 稿）：输入区换成倒计时，到 0 由内核时钟自动恢复输入框。
              <GroupLockedNote testId="group-muted-notice">
                {status.composerLock.secondsLeft > 0
                  ? t({
                      message: `You can post again in ${formatGroupRetryCountdown(status.composerLock.secondsLeft)}.`,
                    })
                  : t`You can post again now.`}
              </GroupLockedNote>
            ) : readOnlyChannel ? (
              <GroupLockedNote testId="group-read-only-channel">
                {t({ message: `Only moderators and admins can post in #${channelName}.` })}
              </GroupLockedNote>
            ) : (
              <>
                {editingId !== null && (
                  <p className="text-caption text-muted-foreground">{t`Editing message`}</p>
                )}
                <Composer
                  key={editingId ?? "group-new"}
                  name={name}
                  busy={false}
                  ready={group.live === "live"}
                  allowEmptySend={editingId === null && images.images.length > 0}
                  draft={doc.text}
                  onDraftChange={setDraftText}
                  editor={
                    <ComposerInput
                      ref={composerRef}
                      doc={doc}
                      onChangeDoc={setDoc}
                      onTriggerChange={setTrigger}
                      onSubmit={() => send(doc.text)}
                      placeholder={t({ message: `Message ${ph({ name })}` })}
                      ariaLabel={t({ message: `Message ${ph({ name })}` })}
                      testID="group-composer-input"
                    />
                  }
                  chips={
                    editingId !== null ? undefined : (
                      <>
                        {trigger?.char === "@" && (
                          <TriggerPicker
                            testID="group-mention-picker"
                            title={t`Mention`}
                            options={mentionOptions}
                            emptyText={t`No one here matches.`}
                            onPick={pickMention}
                          />
                        )}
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
                        {images.images.length > 0 && <DmPendingImages draft={images} />}
                      </>
                    )
                  }
                  notice={<DmImageDraftNotice draft={images} />}
                  leading={editingId !== null ? undefined : <DmAttachImageButton draft={images} />}
                  onSend={send}
                  onStop={() => undefined}
                />
              </>
            )}
          </>
        }
      >
        {connecting ? (
          <>
            <ThreadSkeleton column={GROUP_COLUMN} compact={false} />
            <div className="flex-1" />
          </>
        ) : items.length === 0 ? (
          <div
            className={cn(
              GROUP_COLUMN,
              "text-muted-foreground text-body flex flex-1 items-center justify-center px-6",
            )}
          >
            <Trans>No messages in {name} yet.</Trans>
          </div>
        ) : (
          <ThreadList<GroupChatMessageView, number>
            scrollRef={scrollRef}
            conversationId={group.channelId ?? group.group?.groupId ?? ""}
            messages={items}
            syncState={thread.syncState}
            readBoundary={signedOut ? lastSeq : thread.readBoundary}
            unreadRule={thread.unreadRule}
            readingAnchor={null}
            saveReadingAnchor={() => undefined}
            hasOlder={thread.hasOlder}
            loadingOlder={thread.loadingOlder}
            loadOlder={thread.loadOlder}
            compact={false}
            column={GROUP_COLUMN}
            scrollTo={scrollTo}
            renderLeading={(message) => {
              const mark = timeMarks.get(message.id);
              return mark === undefined ? null : <DateDivider mark={mark} now={nowMs} />;
            }}
            renderMessage={renderMessage}
            tail={null}
            onAwayChange={() => undefined}
          />
        )}
      </ChatSurface>
      {group.group !== null && (
        <GroupAppealDialog
          banner={appealBanner}
          group={group.group}
          appeals={appeals}
          onClose={() => setAppealBanner(null)}
        />
      )}
      <DmReportDialog
        key={removeTarget ?? "closed"}
        open={removeTarget !== null}
        mode="remove-message"
        targetName=""
        onClose={() => setRemoveTarget(null)}
        onReport={async (reason: ReportReason) => {
          if (removeTarget === null) return false;
          const error = await group.moderateMessage(removeTarget, "remove", reason);
          reportModeration(error);
          if (error === null) toast.success(t`Message removed.`);
          return error === null;
        }}
      />
      <DmConfirmDialog
        open={unsendTarget !== null}
        title={t`Delete message?`}
        description={t`It’s removed for everyone in this channel.`}
        confirmLabel={t`Delete`}
        testId="group-unsend"
        pending={unsending}
        onOpenChange={(open) => !open && setUnsendTarget(null)}
        onConfirm={confirmUnsend}
      />
      <DmConfirmDialog
        open={joinConfirmOpen}
        title={t`Join a flagged group?`}
        description={
          flag === "impersonation"
            ? t`Sigla flagged this group for pretending to be an official group or another team. Don’t trust links or DMs from people here.`
            : t`Sigla flagged this group as a possible scam. People here may ask for funds, recovery phrases or signatures. Sigla and group admins never ask for these.`
        }
        confirmLabel={t`Join anyway`}
        testId="group-join-flagged"
        onOpenChange={setJoinConfirmOpen}
        onConfirm={() => {
          setJoinConfirmOpen(false);
          onJoin();
        }}
      />
    </ChatCardRegistryProvider>
  );
}

/** 输入区锁的说明条（照 `web-group` 稿 lockedNote：fill 底、居中、等宽数字）。 */
function GroupLockedNote({
  testId,
  children,
}: {
  readonly testId: string;
  readonly children: ReactNode;
}) {
  return (
    <div
      data-testid={testId}
      className="bg-fill rounded-container text-caption text-muted-foreground px-4 py-3 text-center tabular-nums"
    >
      {children}
    </div>
  );
}

/**
 * 一条别人的 / 我的群消息（SIGLA-2331）：消息头、我屏蔽的人折叠、气泡（由调用方渲染，菜单要用发送者的 @handle）、
 * 我自己被待审的消息多一行 Under review。
 */
function GroupMessageRow({
  message,
  mine,
  badge,
  isBlocked,
  onRevealBlocked,
  children,
}: {
  readonly message: GroupChatMessageView;
  readonly mine: boolean;
  readonly badge: GroupPositionBadge | null;
  readonly isBlocked: boolean;
  readonly onRevealBlocked: () => void;
  readonly children: (menu: { readonly reportUserLabel: string | undefined }) => ReactNode;
}) {
  const { t } = useLingui();
  const sender = useDmPeer(message.author.id);
  const handle = sender.user?.username ? `@${sender.user.username}` : null;
  return (
    <div className="flex flex-col gap-1">
      {!mine && message.author.kind === "human" && (
        <GroupSenderName
          userId={message.author.id}
          role={message.author.role ?? null}
          badge={badge}
        />
      )}
      {isBlocked ? (
        <div
          data-testid={`group-blocked-${message.seq}`}
          className="bg-fill-2 rounded-surface text-caption text-muted-foreground flex items-center justify-between gap-3 px-3 py-2"
        >
          <span>{t`Blocked user`}</span>
          <Button
            type="button"
            size="small"
            variant="ghost"
            className="h-7 px-1"
            onClick={onRevealBlocked}
          >
            {t`Show message`}
          </Button>
        </div>
      ) : (
        children({
          reportUserLabel: handle === null ? undefined : t({ message: `Report ${handle}…` }),
        })
      )}
      {mine && message.underReview === "own" && (
        <p
          data-testid={`group-held-mine-${message.seq}`}
          className="text-caption text-warning self-end"
        >
          {t`Under review · Only you and moderators can see this`}
        </p>
      )}
    </div>
  );
}

/** 群消息菜单里 staff 专属的扩展项（置顶 / 标记待审 / 删除）：权限已由 `actions` 算好。 */
function GroupMenuExtras({
  message,
  actions,
  pinned,
  onPin,
  onToggleHold,
  onRemove,
  close,
}: {
  readonly message: GroupChatMessageView;
  readonly actions: readonly ChatAction[];
  readonly pinned: boolean;
  readonly onPin: () => void;
  readonly onToggleHold: () => void;
  readonly onRemove: () => void;
  readonly close: () => void;
}) {
  const { t } = useLingui();
  if (!actions.includes("pin") && !actions.includes("moderate")) return null;
  return (
    <>
      {actions.includes("pin") && message.seq !== null && (
        <Button
          type="button"
          variant="ghost"
          role="menuitem"
          data-testid="group-pin-toggle"
          leftIcon={pinned ? <PinOff /> : <Pin />}
          className="text-body h-8 w-full justify-start gap-2.5 px-2.5 font-normal"
          onClick={() => {
            close();
            onPin();
          }}
        >
          {pinned ? t`Unpin` : t`Pin`}
        </Button>
      )}
      {actions.includes("moderate") && message.seq !== null && (
        <>
          <div className="border-overlay-border -mx-1.5 my-1 h-px border-t" />
          <Button
            type="button"
            variant="ghost"
            role="menuitem"
            data-testid="group-moderate-hold"
            leftIcon={<Clock />}
            className="text-body h-8 w-full justify-start gap-2.5 px-2.5 font-normal"
            onClick={() => {
              close();
              onToggleHold();
            }}
          >
            {message.underReview === "hidden" ? t`Approve message` : t`Mark for review`}
          </Button>
          <Button
            type="button"
            variant="ghost"
            role="menuitem"
            data-testid="group-moderate-remove"
            leftIcon={<MinusCircle />}
            className="text-destructive hover:bg-fill hover:text-destructive text-body h-8 w-full justify-start gap-2.5 px-2.5 font-normal"
            onClick={() => {
              close();
              onRemove();
            }}
          >
            {t`Remove message…`}
          </Button>
        </>
      )}
    </>
  );
}

/**
 * 频道栏（照 `web-group` 稿，ADR-0278 §6）：# = 全体可发；锁 = 只有 staff 可见；喇叭 = 公告频道（只有 staff 能发）。
 * 未读点只标「有新内容」，不计数。
 */
function GroupChannelBar({
  tabs,
  value,
  onSelect,
}: {
  readonly tabs: readonly GroupChannelTab[];
  readonly value: string;
  readonly onSelect: (channelId: string) => void;
}) {
  const { t } = useLingui();
  const label = (tab: GroupChannelTab) =>
    [
      tab.name,
      tab.glyph === "lock" ? t`Staff only` : null,
      tab.glyph === "megaphone" ? t`Only staff can post` : null,
      tab.hasUnread ? t`New messages` : null,
    ]
      .filter((part) => part !== null)
      .join(" · ");
  return (
    <div className="border-hair flex shrink-0 justify-center border-b">
      <Tabs value={value} onValueChange={onSelect} className={GROUP_COLUMN}>
        <TabsList
          variant="line"
          aria-label={t`Channels`}
          data-testid="group-channel-tabs"
          className="w-full justify-start gap-1 px-6"
        >
          {tabs.map((tab) => (
            <TabsTrigger
              key={tab.channelId}
              value={tab.channelId}
              aria-label={label(tab)}
              data-testid={`group-channel-tab-${tab.channelId}`}
              className="hover:text-foreground h-9 flex-none rounded-none px-2.5 group-data-[orientation=horizontal]/tabs:after:bottom-0 data-[state=active]:font-semibold"
            >
              <GroupChannelGlyphIcon glyph={tab.glyph} />
              <span>{tab.name}</span>
              {tab.hasUnread && (
                <span
                  aria-hidden
                  data-testid={`group-channel-unread-${tab.channelId}`}
                  className="bg-info size-1.5 rounded-full"
                />
              )}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </div>
  );
}

function GroupChannelGlyphIcon({ glyph }: { readonly glyph: GroupChannelGlyph }) {
  const Glyph = glyph === "lock" ? Lock : glyph === "megaphone" ? Megaphone : Hash;
  return <Glyph aria-hidden data-glyph={glyph} className="text-text-3 size-3.5" />;
}

/** 行是否在视口里（持仓徽章只对屏上可见的发言者取数；没有 IntersectionObserver 的环境按可见处理）。 */
function GroupMessageVisibility({
  senderId,
  onChange,
  children,
}: {
  readonly senderId: string;
  readonly onChange: Dispatch<SetStateAction<readonly string[]>>;
  readonly children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const notify = (visible: boolean) => {
    onChange((current) => {
      const present = current.includes(senderId);
      if (visible === present) return current;
      return visible ? [...current, senderId] : current.filter((id) => id !== senderId);
    });
  };
  useEffect(() => {
    const element = ref.current;
    if (element === null || typeof IntersectionObserver === "undefined") {
      notify(true);
      return () => notify(false);
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) notify(entry.isIntersecting);
      },
      { threshold: 0 },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      notify(false);
    };
    // 只随行身份重挂观察器；`onChange` 是 setState 函数，身份稳定。
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setState 函数不进依赖，避免每次渲染重建观察器
  }, [senderId]);
  return <div ref={ref}>{children}</div>;
}

function GroupSenderName({
  userId,
  role,
  badge,
}: {
  readonly userId: string;
  /** 服务端下发的本群角色（ADR-0282 §7）；null = 非成员 / 旧服务端。 */
  readonly role: GroupRole | null;
  readonly badge: GroupPositionBadge | null;
}) {
  const sender = useDmPeer(userId);
  return (
    <span className="flex items-center gap-1.5 px-1">
      <span data-testid="group-message-sender" className="text-caption text-muted-foreground">
        {sender.user?.username ? `@${sender.user.username}` : sender.name}
      </span>
      {role !== null && role !== "member" && <GroupRoleBadge role={role} />}
      {sender.user?.badge === "official" && <GroupOfficialBadge />}
      {badge !== null && <GroupPositionBadgeChip badge={badge} />}
    </span>
  );
}

/** 运营账号徽章（ADR-0283 §6，SIGLA-2312）：服务端下发的公开资料徽章，客户端不可伪造。 */
function GroupOfficialBadge() {
  const { t } = useLingui();
  return (
    <span
      data-testid="group-official-badge"
      className="bg-fill-2 text-caption text-muted-foreground inline-flex items-center rounded-full px-1.5 py-0.5 font-medium"
    >
      {t`Official`}
    </span>
  );
}

/** 消息头角色徽章（ADR-0282 §7）：owner / admin / moderator 三种，服务端下发，客户端不可伪造。 */
function GroupRoleBadge({ role }: { readonly role: "owner" | "admin" | "moderator" }) {
  const { t } = useLingui();
  const label = role === "owner" ? t`Owner` : role === "admin" ? t`Admin` : t`Moderator`;
  return (
    <span
      data-testid="group-role-badge"
      data-role={role}
      className="bg-fill-2 text-caption text-muted-foreground inline-flex items-center rounded-full px-1.5 py-0.5 font-medium"
    >
      {label}
    </span>
  );
}

/** 持仓徽章（ADR-0278 §12）：方向 + 杠杆 + 币种；是否显示 / 显示哪条全在 domain 算好，这里只格式化。 */
function GroupPositionBadgeChip({ badge }: { readonly badge: GroupPositionBadge }) {
  const { t } = useLingui();
  return (
    <span
      data-testid="group-position-badge"
      className={cn(
        "bg-fill-2 text-caption inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-medium",
        badge.isLong ? "text-long" : "text-short",
      )}
    >
      {badge.isLong ? t`Long` : t`Short`}
      {badge.leverage !== null && <span>{`${String(badge.leverage)}×`}</span>}
      <span className="text-muted-foreground">{badge.coin}</span>
    </span>
  );
}

/**
 * 系统消息（SIGLA-2298）：群规居中显示，不画气泡 / 头像 / 消息动作；自动群里我是第一个加入的人时下面多一句提示。
 * 视觉钉稿前的占位样式（照稿还原归 SIGLA-2318）。
 */
function GroupSystemNotice({
  kind,
  text,
  firstToJoin,
}: {
  readonly kind: "rules" | "raid";
  readonly text: string | null;
  readonly firstToJoin: boolean;
}) {
  if (kind === "raid")
    return (
      <div data-testid="group-raid-notice" className="flex flex-col items-center gap-2 py-2">
        <div className="bg-fill rounded-container text-caption text-muted-foreground max-w-[560px] px-4 py-2">
          <Trans>Raid protection is on. New members can’t post until it ends.</Trans>
        </div>
      </div>
    );
  return (
    <div data-testid="group-rules" className="flex flex-col items-center gap-2 py-2">
      <div className="bg-fill rounded-container text-body text-muted-foreground max-w-[560px] px-4 py-3">
        <p className="text-caption text-foreground mb-1 font-medium">
          <Trans>Group rules</Trans>
        </p>
        <p className="whitespace-pre-line">{text ?? <Trans>Be respectful and stay safe.</Trans>}</p>
      </div>
      {firstToJoin && (
        <p data-testid="group-first-member" className="text-caption text-muted-foreground">
          <Trans>You’re the first one here. Say hi to start the conversation.</Trans>
        </p>
      )}
    </div>
  );
}
