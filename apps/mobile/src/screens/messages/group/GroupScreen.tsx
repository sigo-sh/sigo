// 群页（SIGLA-2289 曳光弹；回复 / 表情 / 编辑 / 删除 / 置顶 SIGLA-2292）：`/groups/<groupId>`。公开群任何登录用户可读
// （访客），加入后可发。视觉钉稿前复用私信页的列表 / 气泡 / 输入栏与消息动作 sheet（照稿还原归 SIGLA-2318）。
// 消息动作的权限与时限都在服务端判：按钮只按角色显示，拒绝码就地提示。
// 消息层照稿还原（SIGLA-2331，`mobile-group-*` 稿）：置顶条 + 置顶 sheet、处置 / 防突袭横幅、墓碑两种文案、
// 被回复已删、长按动作 sheet 分组（访客只有举报）、Remove message… 选原因、输入区锁（归档 / 禁言倒计时 / 撤权）。
// 访客与门（SIGLA-2335，`mobile-group-guest` / `mobile-group-gates` 稿）：被封禁 / 被移出私密群只留群头 + 处置面板
// （原因 · 日期 · 申诉期 + Appeal），不存在连群名也不给（Discover groups 去群目录）；社区规则门只换输入栏；
// 群标识红色警示 + 加入前系统确认；加入条（未登录 / 没设用户名 / Join）；系统通知横幅；Not sent 行的 Join group。
import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { msg, ph } from "@lingui/core/macro";
import { Plural, Trans, useLingui } from "@lingui/react/macro";
import { useLocalSearchParams, useRouter } from "expo-router";

import type { BotMessageFocus } from "@sigla/bot";
import {
  chatTextOf,
  EMPTY_COMPOSER_DOC,
  plainTextOf,
  richTextEntitiesOf,
  richTextFromPlain,
  type ChatAction,
  type ComposerDoc,
  type ComposerTrigger,
} from "@sigla/chat-kernel";
import {
  useDmInbox,
  useDmPeerProfiles,
  useDmSession,
  useGroupAppeals,
  useGroupChannelBar,
  useGroupConversation,
  useGroupMentionJump,
  useGroupSpeakerBadges,
  useGroupThreadStatus,
  useInboxMuteClock,
  useMyBlockedIds,
  useNoticeReason,
  useSystemNotifications,
  type GroupActionError,
  type GroupChatMessageView,
  type GroupConversation,
  type GroupInboxEntryView,
  type GroupInboxMentionView,
  type GroupMessageActionError,
  type GroupNoticeBanner,
  type GroupPageGate,
  type GroupPositionBadge,
  type GroupRole,
  type ReportReason,
} from "@sigla/social";
import {
  dayLabel,
  formatGroupRetryCountdown,
  GROUP_QUICK_REACTIONS,
  groupCanMentionAll,
  groupChannelReadOnly,
  groupEffectiveNotify,
  groupFlagOf,
  groupMentionCandidateIds,
  groupMentionCandidateMatches,
  groupPageGateOf,
  groupPageIsBare,
  groupRejectionHidesBody,
  groupSystemBannersOf,
  isGroupChannelId,
  isInboxEntryMuted,
  lastReadChannelId,
} from "@sigla/social/shell";

import { ComposerInput, type ComposerInputHandle } from "../../../platform/chat/ComposerInput";
import type { ThreadScrollRequest } from "../../../platform/chat/thread/threadScroll";
import type { ThreadSource } from "../../../platform/chat/thread/threadSource";
import { ThreadList } from "../../../platform/chat/ThreadList";
import { ThreadSkeleton } from "../../../platform/chat/ThreadSkeleton";
import { useScreenVisibility } from "../../../platform/chat/useScreenVisibility";
import { notify } from "../../../platform/feedback/feedback";
import { trendTone } from "../../../platform/format/signedTone";
import { hapticImpact } from "../../../platform/haptics/haptics";
import { ScreenDemandBoundary } from "../../../platform/navigation/ScreenDemandBoundary";
import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { ScreenErrorBoundary } from "../../../platform/navigation/ScreenErrorBoundary";
import { useDmPeer } from "../../../platform/social/useDmPeer";
import { useGroupGuestLogin } from "../../../platform/social/useGroupGuestLogin";
import { useThemeColors } from "../../../platform/theme/useThemeColors";
import { publicUserSource } from "../../../platform/users/publicUserSource";
import {
  Button,
  ChatComposer,
  ChatSurface,
  DateDivider,
  Header,
  Icon,
  IconButton,
  MessageActions,
  MessageRow,
  ReplyPreview,
  Screen,
  Sheet,
  StatePanel,
  toneClass,
  TriggerPicker,
  useConfirmDestructive,
  useHeaderOverlap,
  useSheetWith,
  type IconName,
  type TriggerPickerOption,
} from "../../../ui";
import { CashtagTriggerPicker } from "../CashtagTriggerPicker";
import { DmAttachments } from "../DmAttachments";
import { DmImageDraftRow, useDmImageDraft } from "../DmImageDraft";
import { DmReportSheet, type DmReportRequest } from "../DmReportSheet";
import { DmTermsGate } from "../DmTermsGate";
import { useChatCashtagNavigation } from "../useMobileChatCashtagNavigation";
import { GroupAppealSheet, type GroupAppealSubject } from "./GroupAppealSheet";
import { GroupChannelBar } from "./GroupChannelBar";
import { GroupHeaderMenu } from "./GroupHeaderMenu";
import { GroupNotifySheet, type GroupNotifyChoice } from "./GroupNotifySheet";
import { GroupPinBar } from "./GroupPinBar";
import { GroupSendRejection } from "./GroupSendRejection";
import { GroupThreadBanners } from "./GroupThreadBanners";

/** 键盘弹起时输入胶囊与键盘之间留的缝（与私信页同一份）。 */
const KEYBOARD_GAP = 8;
const COMPOSER_MIN_BOTTOM = 12;

/** 引用摘录：消息正文转纯文本；无正文（卡片 / 附件）时无摘录。 */
function replyExcerptOf(message: GroupChatMessageView): string | null {
  const text = chatTextOf(message);
  return text === null ? null : plainTextOf(text);
}

export function GroupScreen() {
  return (
    <ScreenErrorBoundary scope="group">
      <ScreenDemandBoundary>
        <GroupScreenBody />
      </ScreenDemandBoundary>
    </ScreenErrorBoundary>
  );
}

function GroupScreenBody() {
  const params = useLocalSearchParams<{
    groupId?: string | string[];
    channel?: string | string[];
    seq?: string | string[];
  }>();
  const groupId = typeof params.groupId === "string" ? params.groupId : "";
  // 推送点开直达那条消息（PRD §F）：深链带 `seq`。
  const focusSeq =
    typeof params.seq === "string" && /^\d{1,15}$/.test(params.seq) ? Number(params.seq) : null;
  // seq 按频道编号：深链带上那条消息所在的频道，打开就落到它。
  const focusChannelId =
    typeof params.channel === "string" && isGroupChannelId(params.channel) ? params.channel : null;
  const session = useDmSession();

  return (
    <Screen surface="chat" underHeader testID="group-screen">
      {session === null ? (
        <GuestGroup groupId={groupId} focusSeq={focusSeq} focusChannelId={focusChannelId} />
      ) : (
        <SignedInGroup
          key={`${session.userId}:${groupId}`}
          userId={session.userId}
          groupId={groupId}
          focusSeq={focusSeq}
          focusChannelId={focusChannelId}
        />
      )}
    </Screen>
  );
}

/** 未登录访客（SIGLA-2297）：公开群只读；加入时走登录门。 */
function GuestGroup({
  groupId,
  focusSeq,
  focusChannelId,
}: {
  readonly groupId: string;
  readonly focusSeq: number | null;
  readonly focusChannelId: string | null;
}) {
  const { t } = useLingui();
  const demand = useScreenDemand();
  const onLogin = useGroupGuestLogin();
  const group = useGroupConversation(null, groupId, demand, focusChannelId);
  const info = group.group;
  const gate = groupPageGateOf({ status: group.status, view: info, notices: [] });

  return (
    <>
      <Header
        title={groupTitleOf(gate, info?.name ?? null, t`Group`)}
        border={false}
        right={
          // 未登录访客：⋯ 里只有 Copy link（SIGLA-2335 遗留，照 `mobile-group` 稿）。
          info === null || groupPageIsBare(gate) ? undefined : (
            <GroupHeaderMenu
              groupId={groupId}
              groupName={info.name}
              privateGroup={info.visibility === "private"}
              member={false}
              owner={false}
              signedIn={false}
              onOpenSettings={() => undefined}
              onChooseOwner={() => undefined}
              onReport={() => undefined}
              onLeave={() => undefined}
            />
          )
        }
      />
      {group.status === "loading" ? (
        <ThreadSkeleton testID="group-thread-skeleton" insetTop={0} insetBottom={0} />
      ) : gate.kind === "not-found" ? (
        <GroupNotFoundPanel />
      ) : group.status === "error" ? (
        <StatePanel
          testID="group-error"
          fill
          tone="short"
          message={t`Couldn’t open this group. Check your connection and try again.`}
          retryLabel={t`Try again`}
          onRetry={group.reload}
        />
      ) : (
        <GroupThread
          selfId=""
          group={group}
          mentions={[]}
          focusSeq={focusSeq}
          signedOut
          onLogin={onLogin}
        />
      )}
    </>
  );
}

function SignedInGroup({
  userId,
  groupId,
  focusSeq,
  focusChannelId,
}: {
  readonly userId: string;
  readonly groupId: string;
  readonly focusSeq: number | null;
  readonly focusChannelId: string | null;
}) {
  const { t } = useLingui();
  const router = useRouter();
  const demand = useScreenDemand();
  // 打开落到上次看的频道（ADR-0281 §1）：游标在本人收件箱 DO 里。
  const inbox = useDmInbox({ userId }, demand);
  const entry = inbox.groups.find((candidate) => candidate.groupId === groupId);
  const preferredChannelId =
    focusChannelId ?? (entry === undefined ? null : lastReadChannelId(entry));
  const group = useGroupConversation({ userId }, groupId, demand, preferredChannelId);
  const info = group.group;
  const notifySheet = useSheetWith<GroupInboxEntryView, GroupNotifyChoice>();
  const reportSheet = useSheetWith<DmReportRequest>();
  const blockedIds = useMyBlockedIds(userId);
  // 门（被封禁 / 被移出私密群 / 不存在）：判定在内核，面板上的处置取挂着的那条通知（带申诉状态）。
  const appeals = useGroupAppeals(userId, true);
  const threadStatus = useGroupThreadStatus(info, appeals.byDisposition);
  const gate = groupPageGateOf({ status: group.status, view: info, notices: threadStatus.notices });
  const bare = groupPageIsBare(gate);
  const panelAppealSheet = useSheetWith<GroupAppealSubject>();
  const openReportGroup = () =>
    void reportSheet.present({
      mode: "group",
      item: null,
      name: info?.name ?? t`this group`,
      handle: info?.name ?? t`this group`,
    });
  const openSettings = () =>
    router.push({ pathname: "/group-settings/[groupId]", params: { groupId } });
  const openModeration = () =>
    router.push({ pathname: "/group-settings/[groupId]/moderation", params: { groupId } });
  const openMembers = () =>
    router.push({ pathname: "/group-settings/[groupId]/members", params: { groupId } });
  const muteNow = useInboxMuteClock(entry === undefined ? [] : [entry]);
  const reportNotifyError = () => notify(t`Couldn’t update notifications. Try again.`, "error");
  const openNotify = () => {
    if (entry === undefined) return;
    void notifySheet.present(entry).then((outcome) => {
      if (outcome.status !== "confirmed") return;
      const choice = outcome.value;
      const done =
        choice.kind === "notify"
          ? inbox.setGroupNotify(groupId, choice.notify)
          : inbox.muteGroup(groupId, choice.duration);
      void done.catch(reportNotifyError);
    });
  };

  const leave = () => {
    void group.leave().then((error) => {
      if (error === "OWNER_MUST_TRANSFER") notify(t`Owners can’t leave their own group.`, "error");
      else if (error !== null) notify(t`Couldn’t leave this group. Try again.`, "error");
      else router.back();
    });
  };

  return (
    <>
      <Header
        title={groupTitleOf(gate, info?.name ?? null, t`Group`)}
        border={false}
        right={
          bare || info === null ? undefined : (
            // 照 `mobile-group` 稿：成员 = 铃铛 + ⋯（Group settings · Copy link · Report group… · Leave group）；
            // 已登录访客只有 ⋯（Copy link · Report group…）。
            <View className="flex-row items-center">
              {entry !== undefined && group.role !== null && (
                <IconButton
                  testID="group-notify-menu"
                  name={
                    groupEffectiveNotify(entry, muteNow) === "none"
                      ? "notifications-off-outline"
                      : "notifications-outline"
                  }
                  accessibilityLabel={t`Notification settings`}
                  onPress={openNotify}
                />
              )}
              <GroupHeaderMenu
                groupId={groupId}
                groupName={info.name}
                privateGroup={info.visibility === "private"}
                member={group.role !== null}
                owner={group.role === "owner"}
                signedIn
                onOpenSettings={openSettings}
                onChooseOwner={openMembers}
                onReport={openReportGroup}
                onLeave={leave}
              />
            </View>
          )
        }
      />
      {group.status === "loading" ? (
        <ThreadSkeleton testID="group-thread-skeleton" insetTop={0} insetBottom={0} />
      ) : gate.kind === "not-found" ? (
        <GroupNotFoundPanel />
      ) : group.status === "error" ? (
        <StatePanel
          testID="group-error"
          fill
          tone="short"
          message={t`Couldn’t open this group. Check your connection and try again.`}
          retryLabel={t`Try again`}
          onRetry={group.reload}
        />
      ) : gate.kind === "sanctioned" ? (
        <GroupSanctionPanel
          gate={gate}
          onAppeal={(banner) => {
            if (info === null) return;
            void panelAppealSheet.present({
              group: info,
              banner,
              submit: (message) => appeals.submit(groupId, banner.notice.noticeId, message),
            });
          }}
        />
      ) : (
        <GroupThread
          selfId={userId}
          group={group}
          mentions={entry?.mentions ?? []}
          focusSeq={focusSeq}
          blockedIds={blockedIds}
          onReportItem={(item) =>
            void reportSheet.present({
              mode: "message",
              item,
              name: info?.name ?? t`this group`,
              handle: info?.name ?? t`this group`,
            })
          }
          onReportUser={(item, handle) =>
            void reportSheet.present({
              mode: "user",
              item,
              name: info?.name ?? t`this group`,
              handle: handle === "" ? t`this user` : handle,
            })
          }
          onReviewRaid={openModeration}
        />
      )}
      <Sheet controller={notifySheet.controller} testID="group-notify-sheet">
        {notifySheet.subject !== null && (
          <GroupNotifySheet
            entry={notifySheet.subject}
            muted={isInboxEntryMuted(notifySheet.subject, muteNow)}
            onSelect={(choice) => notifySheet.controller.confirm(choice)}
          />
        )}
      </Sheet>
      <DmReportSheet
        sheet={reportSheet}
        onReport={async (request, reason: ReportReason) => {
          const error =
            request.mode === "group"
              ? await group.reportGroup(reason)
              : request.mode === "user"
                ? request.item === null
                  ? "BAD_REQUEST"
                  : await group.reportUser(request.item.author.id, reason)
                : request.item?.seq === null || request.item?.seq === undefined
                  ? "BAD_REQUEST"
                  : await group.reportMessage(request.item.seq, reason);
          if (error === null) notify(t`Report sent.`);
          else if (error === "REPORT_LIMIT")
            notify(t`You’ve reached today’s report limit.`, "error");
          else notify(t`Couldn’t send the report. Try again.`, "error");
          return error === null;
        }}
      />
      <GroupAppealSheet sheet={panelAppealSheet} />
    </>
  );
}

/** 服务端拒绝码 → 就地提示（时限 / 权限 / 表情上限）。 */
function useGroupActionErrors() {
  const { t } = useLingui();
  return (error: GroupMessageActionError | null): GroupMessageActionError | null => {
    if (error === null) return null;
    if (error === "EDIT_WINDOW_CLOSED")
      notify(t`Messages can only be edited in the first 15 minutes.`, "error");
    else if (error === "NOT_SENDER") notify(t`You can only change your own messages.`, "error");
    else if (error === "MESSAGE_NOT_FOUND")
      notify(t`This message is no longer available.`, "error");
    else if (error === "REACTION_LIMIT")
      notify(t`This message already has the maximum number of reactions.`, "error");
    else if (error === "FORBIDDEN") notify(t`Only moderators can pin messages.`, "error");
    else if (error === "PIN_LIMIT")
      notify(t`This channel already has 50 pinned messages.`, "error");
    else if (error === "GROUP_ARCHIVED") notify(t`This group is archived and read-only.`, "error");
    else if (error === "MESSAGE_ARCHIVED")
      notify(t`Messages older than 3 days are read-only.`, "error");
    else notify(t`Couldn’t update the message. Try again.`, "error");
    return error;
  };
}

function GroupThread({
  selfId,
  group,
  mentions,
  focusSeq,
  blockedIds = new Set(),
  onReportItem,
  onReportUser,
  signedOut = false,
  onLogin,
  onReviewRaid,
}: {
  readonly selfId: string;
  readonly group: GroupConversation;
  /** 本人收件箱里这个群还没读到的提及（SIGLA-2293）：「跳到下一条 @」按它走。 */
  readonly mentions: readonly GroupInboxMentionView[];
  /** 推送深链要定位的消息序号（null = 不定位）。 */
  readonly focusSeq: number | null;
  /** 我屏蔽的用户（SIGLA-2306）：消息折叠为「Blocked user」，可点开。 */
  readonly blockedIds?: ReadonlySet<string>;
  /** 举报一条群消息（SIGLA-2306）；由屏持有弹窗。 */
  readonly onReportItem?: (item: GroupChatMessageView) => void;
  /** 举报这条消息的作者（群内用户举报）；`handle` = 作者 @用户名（资料未到 = 空串）。 */
  readonly onReportUser?: (item: GroupChatMessageView, handle: string) => void;
  /** 未登录访客（SIGLA-2297）：底部给「登录后加入」，不是「加入」。 */
  readonly signedOut?: boolean;
  readonly onLogin?: () => void;
  /** 防突袭 staff 横幅的 Review：打开群设置（SIGLA-2331）。 */
  /** 防突袭 staff 横幅的 Review：直达群设置 Moderation（SIGLA-2331 遗留）。 */
  readonly onReviewRaid?: () => void;
}) {
  const { t, i18n } = useLingui();
  const router = useRouter();
  const cashtag = useChatCashtagNavigation();
  const screen = useScreenVisibility();
  const insets = useSafeAreaInsets();
  const insetTop = useHeaderOverlap();
  // 统一输入框（ADR-0365 §9，SIG-249）：正文 + entity 区间归 `@sigla/chat-kernel`，这里只拿 doc 与触发态。
  const [doc, setDoc] = useState<ComposerDoc>(EMPTY_COMPOSER_DOC);
  const [trigger, setTrigger] = useState<ComposerTrigger | null>(null);
  const composerRef = useRef<ComposerInputHandle>(null);
  const [composerEpoch, setComposerEpoch] = useState(0);
  const draft = doc.text;
  const setDraft = (text: string) => {
    setDoc(text === "" ? EMPTY_COMPOSER_DOC : { text, entities: [] });
    setComposerEpoch((epoch) => epoch + 1);
  };
  // @ 候选：本频道最近发言的人（v1 没有成员列表接口）+ admin 及以上的 @all。
  const mentionCandidateIds = groupMentionCandidateIds(
    group.thread.items.map((message) => ({ senderId: message.author.id })),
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
              {
                id: user.username,
                label: `@${user.username}`,
                hint: user.displayName ?? "",
              },
            ];
          }),
        ];
  const pickMention = (option: TriggerPickerOption) => {
    const picked = mentionProfiles.find((profile) => profile.user?.username === option.id);
    const inserted =
      option.id === "all"
        ? composerRef.current?.insert({
            kind: "mention",
            text: "@all",
            ref: "all",
            mentionKind: "all",
          })
        : picked?.user !== undefined && picked.user !== null
          ? composerRef.current?.insert({
              kind: "mention",
              text: `@${picked.user.username}`,
              ref: picked.userId,
              mentionKind: "user",
            })
          : false;
    if (inserted !== false) composerRef.current?.focus();
  };
  const [joinError, setJoinError] = useState<string | null>(null);
  const [scrollTo, setScrollTo] = useState<ThreadScrollRequest | null>(null);
  const scrollNonce = useRef(0);
  // 持仓徽章只对屏上可见消息的发言者取数（ADR-0278 §12）：FlashList 报视口内的消息 id。
  const [visibleMessageIds, setVisibleMessageIds] = useState<readonly string[]>([]);
  const visibleMessageIdSet = new Set(visibleMessageIds);
  const visibleSenderIdSet = new Set<string>();
  for (const message of group.thread.items)
    if (message.author.kind === "human" && visibleMessageIdSet.has(message.id))
      visibleSenderIdSet.add(message.author.id);
  const visibleSenderIds = [...visibleSenderIdSet];
  const badges = useGroupSpeakerBadges({
    groupId: group.group?.groupId ?? "",
    origin: group.group?.origin ?? "user",
    boundMarkets: group.group?.boundMarkets ?? [],
    senderIds: visibleSenderIds,
  });
  // 输入栏的两种带上下文形态（与私信同构）：引用回复 / 编辑。null = 普通发消息。
  const [composerTarget, setComposerTarget] = useState<{
    readonly kind: "reply" | "edit";
    readonly item: GroupChatMessageView;
  } | null>(null);
  const actionsSheet = useSheetWith<GroupChatMessageView>();
  // 举报作者要带 @用户名（SIG-242）：动作菜单只开一条，按当前目标读一次公开资料。
  const actionAuthor = useDmPeer(actionsSheet.subject?.author.id ?? "");
  const actionAuthorHandle = actionAuthor.user?.username ? `@${actionAuthor.user.username}` : "";
  const [revealedBlocked, setRevealedBlocked] = useState<ReadonlySet<string>>(new Set());
  const revealBlocked = (id: string) => setRevealedBlocked((current) => new Set(current).add(id));
  const confirm = useConfirmDestructive();
  const report = useGroupActionErrors();
  /** 处置拒绝码 → 就地提示（SIGLA-2305）。 */
  const reportModeration = (error: GroupActionError | null) => {
    if (error === null) return;
    if (error === "FORBIDDEN") notify(t`Only moderators can do that.`, "error");
    else if (error === "GROUP_ARCHIVED") notify(t`This group is archived and read-only.`, "error");
    else if (error === "MESSAGE_NOT_FOUND")
      notify(t`This message is no longer available.`, "error");
    else if (error === "MESSAGE_ARCHIVED")
      notify(t`Messages older than 3 days are read-only.`, "error");
    else if (error === "BAD_REQUEST") notify(t`That moderation action isn’t valid.`, "error");
    else notify(t`Couldn’t update this message. Try again.`, "error");
  };
  const flag = groupFlagOf(group.group);
  const movedToGroupId = group.group?.movedToGroupId ?? null;
  const movedToName = group.group?.movedToName ?? null;
  const appeals = useGroupAppeals(selfId, !signedOut);
  const appealSheet = useSheetWith<GroupAppealSubject>();
  // 举报结果 / 申诉成立走 Sigla 系统通知通道；本群未读的在群页挂一条，关掉 = 标已读。
  const notifications = useSystemNotifications(signedOut ? null : selfId, !signedOut);
  const systemBanners = groupSystemBannersOf(
    notifications.notifications,
    group.group?.groupId ?? "",
  );
  const join = () => {
    if (signedOut) {
      onLogin?.();
      return;
    }
    if (flag === null) {
      void group.join().then(setJoinError);
      return;
    }
    // 加入被挂诈骗 / 冒充标识的群前二次确认（照 `mobile-group-sheet-join-confirm` 稿：系统 alert）。
    confirm({
      title: t`Join a flagged group?`,
      message:
        flag === "impersonation"
          ? t`Sigla flagged this group for pretending to be an official group or another team. Don’t trust links or DMs from people here.`
          : t`Sigla flagged this group as a possible scam. People here may ask for funds, recovery phrases or signatures. Sigla and group admins never ask for these.`,
      confirmLabel: t`Join anyway`,
      onConfirm: () => void group.join().then(setJoinError),
    });
  };
  // 横幅与输入区锁（SIGLA-2331）：过期禁言 / 已解除撤权 / 过了申诉期的处置由内核收起。
  const status = useGroupThreadStatus(group.group, appeals.byDisposition);
  const removeSheet = useSheetWith<DmReportRequest>();
  const pinnedSeqs = new Set(group.pins.map((pin) => pin.seq));
  const name = group.group?.name ?? "";
  const memberCount = group.group?.memberCount ?? 0;
  const online = group.online;
  const { thread } = group;
  const items = thread.items;
  // 标已读由会话 store 驱动（`conversation-store` → `GroupChannelConnector.markRead`）；访客没有 store，
  // 未读分界退回「当前最大 seq」，不开已读上报。
  const lastSeq = items.reduce((max, message) => Math.max(max, message.seq ?? 0), 0);
  // 频道栏 + 逐频道未读点（SIGLA-2330）；只许 staff 发的频道对普通成员只读，输入区换成说明。
  const demand = useScreenDemand();
  const channelBar = useGroupChannelBar(signedOut ? null : { userId: selfId }, demand, {
    groupId: group.group?.groupId ?? "",
    banned: group.group?.banned === true,
    channels: group.channels,
    activeChannelId: group.channelId,
  });
  const activeChannel = group.channels.find((channel) => channel.channelId === group.channelId);
  const readOnlyChannel = groupChannelReadOnly(group.role, activeChannel);
  const threadSource: ThreadSource<GroupChatMessageView, number> = {
    messages: items,
    syncState: thread.syncState,
    hasOlder: group.hasOlder,
    loadingOlder: group.loadingOlder,
    loadOlder: group.loadOlder,
    readBoundary: signedOut ? lastSeq : thread.readBoundary,
    readingAnchor: null,
    saveReadingAnchor: () => undefined,
  };
  const mentionJump = useGroupMentionJump(mentions, group.channelId);
  // 图片（SIGLA-2294）：复用私信的选图 / 压缩去元数据 / 待发预览，上传走群的频道端口。
  const images = useDmImageDraft(group.uploadImage, group.role !== null, group.rejectImage);
  const closeComposerTarget = () => {
    setComposerTarget(null);
    setDraft("");
    setTrigger(null);
  };
  const openReply = (item: GroupChatMessageView) => setComposerTarget({ kind: "reply", item });
  const openEdit = (item: GroupChatMessageView) => {
    setComposerTarget({ kind: "edit", item });
    // 回填正文时把实体区间一起带回输入框（SIG-255）：只回填文字会让 mention / cashtag 在保存时丢掉。
    const text = chatTextOf(item);
    setDoc(
      text === null
        ? EMPTY_COMPOSER_DOC
        : { text: plainTextOf(text), entities: richTextEntitiesOf(text) },
    );
    setComposerEpoch((epoch) => epoch + 1);
  };
  const send = () => {
    if (composerTarget?.kind === "edit") {
      if (draft.trim() === "") return;
      // 与发送同一份草稿形状：正文 + 输入框里的 entities（trim 与区间平移归内核，SIG-255）。
      void thread
        .edit(composerTarget.item.id, { text: draft, entities: doc.entities })
        .then((error) => {
          if (report(error) === null) {
            hapticImpact();
            closeComposerTarget();
          }
        });
      return;
    }
    if (
      thread.send({
        text: draft,
        replyToId: composerTarget?.item.id ?? null,
        entities: doc.entities,
        attachments: images.images,
      })
    ) {
      hapticImpact();
      images.clear();
      closeComposerTarget();
    }
  };
  const jumpToNextMention = () => {
    const next = mentionJump.next();
    if (next !== null) jumpToPin(next.seq);
  };
  // 推送深链落点：首屏消息里就有那条时，交给列表挂载那一次的落点（initialScrollIndex，不被贴底盖掉）。
  // 落点对象身份是语义（列表按身份判「这次定位处理过没有」）；React Compiler 会按依赖缓存这个值。
  const focusTarget =
    focusSeq === null ? undefined : items.find((message) => message.seq === focusSeq);
  const deepLinkFocus: BotMessageFocus | null =
    focusTarget === undefined ? null : { botId: group.channelId ?? "", messageId: focusTarget.id };
  // 兜底：那条不在首屏（更早的历史）时，连上后往前翻到它再滚过去（只一次；之后用户自己滚）。外部系统同步 = 列表滚动位置。
  const focusedRef = useRef(false);
  const live = group.live === "live" && items.length > 0;
  useEffect(() => {
    if (focusSeq === null || focusedRef.current || !live) return;
    focusedRef.current = true;
    void group.jumpTo(focusSeq).then((id) => {
      if (id === null) return;
      scrollNonce.current += 1;
      setScrollTo({ id, nonce: scrollNonce.current });
    });
  }, [focusSeq, live, group]);
  const jumpToPin = (seq: number) => {
    void group.jumpTo(seq).then((id) => {
      if (id === null) notify(t`Couldn’t find that message yet. Scroll up and try again.`, "error");
      else {
        // 每次点击都换一个 nonce：同一置顶反复点也每次都跳。
        scrollNonce.current += 1;
        setScrollTo({ id, nonce: scrollNonce.current });
      }
    });
  };
  const connecting = group.live !== "live" && items.length === 0;
  const [nowMs] = useState(() => Date.now());
  const runAction = (message: GroupChatMessageView, action: ChatAction) => {
    if (action === "reply") openReply(message);
    else if (action === "edit") openEdit(message);
    else if (action === "remove") {
      confirm({
        message: i18n._(
          msg({
            message: `Delete this message? It’s removed for everyone in the group.`,
          }),
        ),
        confirmLabel: t`Delete`,
        onConfirm: () => {
          void thread.remove(message.id).then(report);
        },
      });
    } else if (action === "report") onReportItem?.(message);
    else if (action === "report-author") onReportUser?.(message, actionAuthorHandle);
    else if (action === "retry") thread.retry(message.id);
    else if (action === "discard") thread.discard(message.id);
  };
  const renderMessage = (message: GroupChatMessageView) => {
    if (message.author.kind === "system") {
      const text = chatTextOf(message);
      return (
        <GroupSystemNotice
          kind={message.systemKind ?? "rules"}
          text={text === null ? null : plainTextOf(text)}
          firstToJoin={group.firstToJoin}
        />
      );
    }
    const mine = message.author.id === selfId;
    const senderId = message.author.id;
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
    const editRejected = () => {
      // 被拒的正文放回输入框改（提及需重选），本地失败行随之删掉。
      const text = chatTextOf(message);
      setComposerTarget(null);
      setDraft(text === null ? "" : plainTextOf(text));
      thread.discard(message.id);
    };
    return (
      <View className="gap-1">
        {!mine && message.removed === null && (
          <GroupSenderName
            userId={senderId}
            role={message.author.role ?? null}
            badge={badges.badgeFor(senderId)}
          />
        )}
        {!mine && blockedIds.has(senderId) && !revealedBlocked.has(message.id) ? (
          <View
            testID={`group-blocked-${message.seq}`}
            className="bg-fill-2 mx-gutter flex-row items-center justify-between gap-3 rounded-lg px-3 py-2"
          >
            <Text className="text-caption text-text-3">
              <Trans>Blocked user</Trans>
            </Text>
            <Button variant="ghost" size="small" onPress={() => revealBlocked(message.id)}>
              <Trans>Show message</Trans>
            </Button>
          </View>
        ) : (
          <MessageRow
            message={display}
            mine={mine}
            actions={thread.actionsOf(message)}
            onAction={(action) => runAction(message, action)}
            onReact={(emoji) => void thread.react(message.id, emoji)}
            onOpenActions={(target) => {
              const found = items.find((candidate) => candidate.id === target.id);
              if (found !== undefined) void actionsSheet.present(found);
            }}
            onOpenEntity={(entity) => {
              if (entity.kind === "link") {
                router.push({ pathname: "/link", params: { url: entity.href } });
                return;
              }
              cashtag.open(entity);
            }}
            isEntityOpenable={cashtag.isOpenable}
            // 群图要从群来源取（签名路径 / 会话读）：投影已把附件归一到 `attachmentItems`，这里直接用。
            renderAttachments={() => (
              <DmAttachments
                conversationId={null}
                messageId={message.seq === null ? null : message.id}
                attachments={message.attachmentItems}
                alignEnd={mine}
              />
            )}
            labels={{
              removed:
                message.removed === "moderator" ? t`Removed by a moderator` : t`Message deleted`,
              replyUnavailable: t`Original message deleted`,
              ...(message.sendRejection === null ? {} : { rejected: null }),
            }}
            footer={
              message.sendRejection === null ? null : (
                <GroupSendRejection
                  testID={`group-message-${message.id}-rejection`}
                  rejection={message.sendRejection}
                  hasImages={message.attachmentItems.length > 0}
                  onRetry={() => thread.retry(message.id)}
                  onDelete={() => thread.discard(message.id)}
                  onEdit={editRejected}
                  onJoin={join}
                />
              )
            }
          />
        )}
        {mine && message.underReview === "own" && (
          <Text
            testID={`group-held-mine-${message.seq}`}
            className="self-end px-gutter text-caption text-warning"
          >
            {t`Under review · Only you and moderators can see this`}
          </Text>
        )}
      </View>
    );
  };

  return (
    <KeyboardAvoidingView
      behavior="padding"
      automaticOffset
      keyboardVerticalOffset={KEYBOARD_GAP - Math.max(insets.bottom, COMPOSER_MIN_BOTTOM)}
      style={{ flex: 1 }}
    >
      <ChatSurface
        banner={
          <View style={{ marginTop: insetTop }}>
            {channelBar !== null && (
              <View className="px-gutter py-2">
                <GroupChannelBar
                  tabs={channelBar}
                  value={group.channelId ?? ""}
                  onSelect={group.selectChannel}
                />
              </View>
            )}
            <GroupPinBar pins={group.pins} onJump={jumpToPin} />
            <GroupThreadBanners
              flag={flag}
              system={systemBanners}
              notices={status.notices}
              raid={status.raid}
              onAppeal={(banner) => {
                const info = group.group;
                if (info === null) return;
                void appealSheet.present({
                  group: info,
                  banner,
                  submit: (message) =>
                    appeals.submit(info.groupId, banner.notice.noticeId, message),
                });
              }}
              onReviewRaid={() => onReviewRaid?.()}
              onDismissSystem={(id) =>
                void notifications
                  .markRead([id])
                  .catch(() => notify(t`Couldn’t update notifications. Try again.`, "error"))
              }
            />
          </View>
        }
        footer={
          <>
            {mentionJump.pendingCount > 0 && (
              <View className="items-end px-gutter pb-1">
                <Button
                  testID="group-jump-mention"
                  variant="secondary"
                  size="small"
                  onPress={jumpToNextMention}
                >
                  {i18n._(
                    msg({ message: `Next mention · ${ph({ count: mentionJump.pendingCount })}` }),
                  )}
                </Button>
              </View>
            )}
            <View className="flex-row items-center gap-1.5 px-gutter pb-1">
              <Text testID="group-members" className="text-caption text-text-3">
                <Plural value={memberCount} one="# member" other="# members" />
              </Text>
              {online !== null && (
                <Text testID="group-online" className="text-caption text-text-3">
                  · <Trans>{online} online</Trans>
                </Text>
              )}
            </View>
            {movedToGroupId !== null ? (
              <View
                testID="group-moved-notice"
                style={{ paddingBottom: Math.max(insets.bottom, COMPOSER_MIN_BOTTOM) }}
                className="mx-gutter mb-3 gap-2 rounded-card bg-fill px-4 py-3"
              >
                <Text className="text-caption text-muted-foreground">
                  {movedToName !== null
                    ? t({ message: `This group has moved to ${movedToName}.` })
                    : t`This group has moved to another group.`}
                </Text>
                <Button
                  size="small"
                  variant="secondary"
                  onPress={() =>
                    router.push({
                      pathname: "/groups/[groupId]",
                      params: { groupId: movedToGroupId },
                    })
                  }
                >
                  {t`Open group`}
                </Button>
              </View>
            ) : status.composerLock?.kind === "archived" ? (
              // 归档群常驻只读说明（SIGLA-2300 遗留，照 `mobile-group` 稿 lockedNote）。
              <GroupLockedNote testID="group-archived-notice" bottom={insets.bottom}>
                {t`This group is archived and read-only.`}
              </GroupLockedNote>
            ) : group.role === null ? (
              // 访客的输入栏 = 加入条（照 `mobile-group-guest` 稿 joinBar）：未登录 → Log in；没设用户名 → Set username。
              <View
                testID="group-join-bar"
                style={{ marginBottom: Math.max(insets.bottom, COMPOSER_MIN_BOTTOM) }}
                className="mx-gutter mt-2 flex-row items-center gap-3 rounded-card bg-fill py-2.5 pr-2.5 pl-4"
              >
                <Text className="flex-1 text-caption text-muted-foreground">
                  {signedOut
                    ? t`Log in to join this group.`
                    : joinError === "USERNAME_REQUIRED"
                      ? t`Set a username before joining groups.`
                      : joinError !== null
                        ? t`Couldn’t join this group. Try again.`
                        : t`Join to send messages in this group.`}
                </Text>
                {joinError === "USERNAME_REQUIRED" && !signedOut ? (
                  <Button
                    testID="group-set-username"
                    variant="primary"
                    onPress={() =>
                      router.push({
                        pathname: "/profile/username",
                        params: { returnTo: "previous" },
                      })
                    }
                  >
                    {t`Set username`}
                  </Button>
                ) : (
                  <Button
                    testID="group-join"
                    variant="primary"
                    loading={group.membershipPending}
                    onPress={join}
                  >
                    {signedOut ? t`Log in` : t`Join`}
                  </Button>
                )}
              </View>
            ) : group.group?.termsAccepted === false ? (
              // 首次在群里发言前须同意社区规则（ADR-0282 §8）：只换掉输入栏，消息照常可读。
              <DmTermsGate
                layout="composer"
                bottomInset={Math.max(insets.bottom, COMPOSER_MIN_BOTTOM)}
                onAccept={group.acceptTerms}
              />
            ) : status.composerLock?.kind === "suspended" ? (
              <GroupLockedNote testID="group-suspended-notice" bottom={insets.bottom}>
                {t`Posting is unavailable on your account.`}
              </GroupLockedNote>
            ) : status.composerLock?.kind === "muted" ? (
              // 禁言中（照 `mobile-group-states` 稿）：输入区换成倒计时，到 0 由内核时钟自动恢复输入框。
              <GroupLockedNote testID="group-muted-notice" bottom={insets.bottom}>
                {status.composerLock.secondsLeft > 0
                  ? i18n._(
                      msg({
                        message: `You can post again in ${ph({ left: formatGroupRetryCountdown(status.composerLock.secondsLeft) })}.`,
                      }),
                    )
                  : t`You can post again now.`}
              </GroupLockedNote>
            ) : readOnlyChannel ? (
              <GroupLockedNote testID="group-read-only-channel" bottom={insets.bottom}>
                {i18n._(
                  msg({
                    message: `Only moderators and admins can post in #${ph({ channelName: activeChannel?.name ?? "" })}.`,
                  }),
                )}
              </GroupLockedNote>
            ) : (
              <>
                {composerTarget !== null && (
                  <ReplyPreview
                    authorName=""
                    excerpt={
                      composerTarget.kind === "edit" ? null : replyExcerptOf(composerTarget.item)
                    }
                    {...(composerTarget.kind === "edit" ? { label: t`Editing message` } : {})}
                    onCancel={closeComposerTarget}
                  />
                )}
                {composerTarget?.kind !== "edit" && trigger?.char === "@" && (
                  <TriggerPicker
                    testID="group-mention-picker"
                    title={t`Mention`}
                    options={mentionOptions}
                    emptyText={t`No one here matches.`}
                    onPick={pickMention}
                  />
                )}
                {composerTarget?.kind !== "edit" && trigger?.char === "$" && (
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
                {composerTarget?.kind !== "edit" && <DmImageDraftRow draft={images} />}
                <ChatComposer
                  testID="group-composer"
                  placeholder={i18n._(msg({ message: `Message ${ph({ name })}` }))}
                  sendLabel={t({ message: "Send", context: "chat-send" })}
                  stopLabel={t`Stop`}
                  value={draft}
                  onChangeText={setDraft}
                  field={
                    <ComposerInput
                      key={`group-composer-${String(composerEpoch)}`}
                      ref={composerRef}
                      doc={doc}
                      onChangeDoc={setDoc}
                      onTriggerChange={setTrigger}
                      placeholder={i18n._(msg({ message: `Message ${ph({ name })}` }))}
                      editable
                      testID="group-composer-input"
                    />
                  }
                  busy={false}
                  ready={group.live === "live"}
                  allowEmptySend={composerTarget?.kind !== "edit" && images.images.length > 0}
                  onSend={send}
                  onStop={() => undefined}
                />
              </>
            )}
          </>
        }
      >
        {(footerHeight) => (
          <View className="flex-1">
            {connecting ? (
              <ThreadSkeleton
                testID="group-thread-skeleton"
                insetTop={insetTop}
                insetBottom={footerHeight}
              />
            ) : items.length === 0 ? (
              <View
                testID="group-empty"
                className="flex-1 items-center justify-center px-gutter"
                style={{ paddingTop: insetTop, paddingBottom: footerHeight }}
              >
                <Text className="text-center text-body text-muted-foreground">
                  {i18n._(msg({ message: `No messages in ${ph({ name })} yet.` }))}
                </Text>
              </View>
            ) : (
              <ThreadList
                thread={threadSource}
                focus={deepLinkFocus}
                unreadRule={thread.unreadRule}
                screen={screen}
                insetTop={insetTop}
                insetBottom={footerHeight}
                scrollTo={scrollTo}
                onViewableIdsChange={setVisibleMessageIds}
                renderTimeMark={(mark) => <DateDivider mark={mark} now={nowMs} />}
                renderMessage={renderMessage}
                createdAtOf={(message) => message.createdAt}
                testIDPrefix="group"
                tail={null}
              />
            )}
          </View>
        )}
      </ChatSurface>
      <GroupAppealSheet sheet={appealSheet} />
      <Sheet controller={actionsSheet.controller} testID="chat-message-actions-sheet">
        {actionsSheet.subject !== null &&
          (() => {
            const message = actionsSheet.subject;
            const actions = thread.actionsOf(message);
            const pinned = message.seq !== null && pinnedSeqs.has(message.seq);
            return (
              <MessageActions
                actions={actions}
                reactions={message.reactions}
                quickReactions={GROUP_QUICK_REACTIONS}
                labels={{ remove: t`Delete…` }}
                menuExtras={(close) => (
                  <>
                    {actions.includes("pin") && (
                      <GroupMenuRow
                        testID="chat-action-pin"
                        icon="pin-outline"
                        label={pinned ? t`Unpin` : t`Pin`}
                        onPress={() => {
                          close();
                          if (message.seq === null) return;
                          void group.pinMessage(message.seq, !pinned).then((error) => {
                            if (report(error) === null)
                              notify(pinned ? t`Message unpinned.` : t`Message pinned.`);
                          });
                        }}
                      />
                    )}
                    {actions.includes("moderate") && (
                      <>
                        <GroupMenuRow
                          testID="chat-action-toggle-hold"
                          icon="time-outline"
                          label={
                            message.underReview === "hidden"
                              ? t`Approve message`
                              : t`Mark for review`
                          }
                          onPress={() => {
                            close();
                            if (message.seq === null) return;
                            void group
                              .moderateMessage(
                                message.seq,
                                message.underReview === "hidden" ? "release" : "hold",
                                "other",
                              )
                              .then(reportModeration);
                          }}
                        />
                        <GroupMenuRow
                          testID="chat-action-remove-message"
                          icon="remove-circle-outline"
                          label={t`Remove message…`}
                          tone="destructive"
                          onPress={() => {
                            close();
                            if (message.seq === null) return;
                            void removeSheet.present({
                              mode: "remove-message",
                              item: message,
                              name: "",
                              handle: "",
                            });
                          }}
                        />
                      </>
                    )}
                  </>
                )}
                onAction={(action) => runAction(message, action)}
                onReact={(emoji) => void thread.react(message.id, emoji)}
                onClose={() => void actionsSheet.controller.confirm()}
              />
            );
          })()}
      </Sheet>
      <DmReportSheet
        sheet={removeSheet}
        onReport={async (request, reason: ReportReason) => {
          const seq = request.item?.seq ?? null;
          if (seq === null) return false;
          const error = await group.moderateMessage(seq, "remove", reason);
          reportModeration(error);
          if (error === null) notify(t`Message removed.`);
          return error === null;
        }}
      />
    </KeyboardAvoidingView>
  );
}

/** 输入区锁的说明条（照稿 lockedNote：fill 底、居中、等宽数字）。 */
function GroupLockedNote({
  testID,
  bottom,
  children,
}: {
  readonly testID: string;
  readonly bottom: number;
  readonly children: string;
}) {
  return (
    <View
      testID={testID}
      style={{ marginBottom: Math.max(bottom, COMPOSER_MIN_BOTTOM) }}
      className="mx-gutter mt-2 rounded-card bg-fill px-4 py-3"
    >
      <Text
        className="text-center text-caption text-muted-foreground"
        style={{ fontVariant: ["tabular-nums"] }}
      >
        {children}
      </Text>
    </View>
  );
}

/** 长按菜单里的来源特有项（置顶 / staff 处置）；与 `ui/patterns/chat` 的菜单行同一视觉，逻辑归群屏。 */
function GroupMenuRow({
  testID,
  icon,
  label,
  tone = "default",
  onPress,
}: {
  readonly testID: string;
  readonly icon: IconName;
  readonly label: string;
  readonly tone?: "default" | "destructive";
  readonly onPress: () => void;
}) {
  const colors = useThemeColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className="border-hair min-h-[48px] flex-row items-center gap-3 border-b px-gutter"
    >
      <Icon
        name={icon}
        size={20}
        color={tone === "destructive" ? colors.short : colors.foreground}
      />
      <Text className={`text-body ${tone === "destructive" ? "text-short" : "text-foreground"}`}>
        {label}
      </Text>
    </Pressable>
  );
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
  const { t } = useLingui();
  const sender = useDmPeer(userId);
  return (
    <View className="flex-row items-center gap-1.5 px-1">
      <Text testID="group-message-sender" className="text-caption text-text-3">
        {sender.user?.username ? `@${sender.user.username}` : sender.name}
      </Text>
      {role !== null && role !== "member" && <GroupRoleBadge role={role} />}
      {sender.user?.badge === "official" && <GroupOfficialBadge />}
      {badge !== null && (
        <View
          testID="group-position-badge"
          className="bg-fill-2 rounded-full flex-row items-center gap-1 px-1.5 py-0.5"
        >
          <Text
            className={`text-caption font-medium ${toneClass(trendTone(badge.isLong ? "up" : "down"))}`}
          >
            {badge.isLong ? t`Long` : t`Short`}
          </Text>
          {badge.leverage !== null && (
            <Text className="text-caption text-text-3">{`${String(badge.leverage)}×`}</Text>
          )}
          <Text className="text-caption text-text-3">{badge.coin}</Text>
        </View>
      )}
    </View>
  );
}

/** 运营账号徽章（ADR-0283 §6，SIGLA-2312）：服务端下发的公开资料徽章，客户端不可伪造。 */
function GroupOfficialBadge() {
  const { t } = useLingui();
  return (
    <View
      testID="group-official-badge"
      className="bg-fill-2 flex-row items-center rounded-full px-1.5 py-0.5"
    >
      <Text className="text-caption font-medium text-text-3">{t`Official`}</Text>
    </View>
  );
}

/**
 * 消息头角色徽章（ADR-0282 §7）：owner / admin / moderator 三种，服务端下发，客户端不可伪造。
 */
function GroupRoleBadge({ role }: { readonly role: "owner" | "admin" | "moderator" }) {
  const { t } = useLingui();
  const label = role === "owner" ? t`Owner` : role === "admin" ? t`Admin` : t`Moderator`;
  return (
    <View
      testID="group-role-badge"
      className="bg-fill-2 flex-row items-center rounded-full px-1.5 py-0.5"
    >
      <Text className="text-caption font-medium text-text-3">{label}</Text>
    </View>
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
      <View testID="group-raid-notice" className="items-center py-2">
        <View className="rounded-card bg-fill px-4 py-2">
          <Text className="text-caption text-muted-foreground">
            <Trans>Raid protection is on. New members can’t post until it ends.</Trans>
          </Text>
        </View>
      </View>
    );
  return (
    <View testID="group-rules" className="items-center gap-2 py-2">
      <View className="rounded-card bg-fill px-4 py-3">
        <Text className="mb-1 text-caption font-semibold text-foreground">
          <Trans>Group rules</Trans>
        </Text>
        <Text className="text-body text-muted-foreground">
          {text ?? <Trans>Be respectful and stay safe.</Trans>}
        </Text>
      </View>
      {firstToJoin && (
        <Text testID="group-first-member" className="text-caption text-muted-foreground">
          <Trans>You’re the first one here. Say hi to start the conversation.</Trans>
        </Text>
      )}
    </View>
  );
}

/** 群头标题：不存在连群名也不给（照稿 title = Group）。 */
function groupTitleOf(gate: GroupPageGate, name: string | null, fallback: string): string {
  return gate.kind === "not-found" || name === null ? fallback : name;
}

/** 不存在 / 私密群对非成员（同答）：一句说明 + Discover groups（群目录）。 */
function GroupNotFoundPanel() {
  const { t } = useLingui();
  const router = useRouter();
  return (
    <View testID="group-not-found" className="flex-1 items-center justify-center gap-3 px-6 pb-28">
      <StatePanel
        testID="group-not-found-message"
        size="sm"
        message={t`This group doesn’t exist or isn’t available.`}
      />
      <Button testID="group-discover" variant="secondary" onPress={() => router.push("/groups")}>
        {t`Discover groups`}
      </Button>
    </View>
  );
}

/** 被封禁 / 被移出私密群：只留群头，整页一句处置 + 原因 · 日期 · 申诉期，可申诉；申诉过后只收起按钮（照稿 banned panel）。 */
function GroupSanctionPanel({
  gate,
  onAppeal,
}: {
  readonly gate: Extract<GroupPageGate, { kind: "sanctioned" }>;
  readonly onAppeal: (banner: GroupNoticeBanner) => void;
}) {
  const { t, i18n } = useLingui();
  const banner = gate.banner;
  const reason = useNoticeReason(banner?.notice.reason ?? "other");
  // 次行整句一条消息（照稿「Reason: spam · Nov 10 · You can appeal until Nov 17.」），语序交给译者。
  const date = dayLabel(i18n, banner?.notice.createdAt) ?? "";
  const appealUntil = dayLabel(i18n, banner?.notice.appealDeadline);
  const sub =
    banner === null
      ? null
      : banner.appeal === "available" && appealUntil !== null
        ? i18n._(
            msg({
              message: `Reason: ${ph({ reason })} · ${ph({ date })} · You can appeal until ${ph({ appealUntil })}.`,
            }),
          )
        : i18n._(msg({ message: `Reason: ${ph({ reason })} · ${ph({ date })}` }));
  return (
    <View
      testID={gate.sanction === "ban" ? "group-banned" : "group-removed"}
      className="flex-1 items-center justify-center gap-3 px-6 pb-28"
    >
      <StatePanel
        testID="group-sanction-message"
        size="sm"
        message={
          gate.sanction === "ban"
            ? t`You’re banned from this group.`
            : t`You were removed from this group.`
        }
      />
      {sub !== null && (
        <Text testID="group-sanction-sub" className="text-center text-caption text-text-3">
          {sub}
        </Text>
      )}
      {banner?.appeal === "available" && (
        <Button testID="group-panel-appeal" variant="secondary" onPress={() => onAppeal(banner)}>
          {t`Appeal`}
        </Button>
      )}
    </View>
  );
}
