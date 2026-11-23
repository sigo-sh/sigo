// 群页（SIGLA-2289 曳光弹；SIG-244 接入 conversation-store）：读群资料与我的角色（HTTP）→ 资料到手后起分片连接器
// （领票 → 分片 WS → 按游标补拉）→ 每个频道一份会话 store（消息 / 分页 / 待发送队列 / 本地副本）→ 读口只读 store。
// 加入 / 退出走 HTTP。频道 = `ConversationKey{ source: 'group', id: channelId }`（ADR-0281 §1 / ADR-0365 §3）。
import { useEffect, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { ChatDraft, Entity } from "@sigla/chat-kernel";
import {
  conversationStoreFor,
  isEmptyConversation,
  loadOlderConversation,
  markConversationRead,
  type ConversationStoreState,
} from "@sigla/conversation-store";
import { newUlid, type MarketDataDemand } from "@sigla/shared-kernel";

import type { DmOutgoingAttachment } from "../../application/dm/dmOutgoing";
import {
  groupChatActionsOf,
  groupChatMessagesOf,
  groupChatUnreadRuleFor,
  isFirstAutoGroupMember,
  type GroupChatThreadModel,
} from "../../application/group/chat/groupChatView";
import {
  discardGroupOutgoing,
  rejectGroupImage,
  retryGroupOutgoing,
  sendGroupMessage,
  type GroupStore,
} from "../../application/group/send/groupOutgoing";
import type { DmImageUploadInput } from "../../application/ports/dmTransport";
import { GroupHttpFailure } from "../../application/ports/groupTransport";
import { GROUP_IMAGE_REJECTED } from "../../domain/calculators/groupSendRejection";
import type { DmCardInput } from "../../domain/dm/dmCard";
import type { GroupModerationReason } from "../../domain/group/groupModeration";
import { isGroupStaff } from "../../domain/group/groupRoles";
import type { GroupRole, ReportReason } from "../../domain/social.types";
import {
  GROUP_HTTP_ERRORS,
  type GroupChannelView,
  type GroupHttpError,
  type GroupMessageView,
  type GroupPinView,
  type GroupRevokedFrame,
  type GroupView,
} from "../../domain/value-objects/groupProtocol";
import {
  dropDmCardForGroup,
  takeDmCardForGroup,
  usePendingDmCardForGroup,
} from "../dm/dmCardShare";
import { useSocialRuntime } from "../socialRuntime";
import type {
  GroupConnectorState,
  GroupLiveStatus,
  GroupMessageActionError,
} from "./GroupChannelConnector";
import { startGroupConversation } from "./groupConversationSync";

/** 图片上传被 CSAM 闸拒收的标记（`uploadImage` 的第三种结果，SIGLA-2328）：壳不报通用上传失败，改落失败行。 */
export type GroupImageUploadRejected = { readonly rejected: true };
export const GROUP_IMAGE_UPLOAD_REJECTED: GroupImageUploadRejected = Object.freeze({
  rejected: true,
});
/** 操作时限（15 分钟编辑）的时钟粒度：到点后最多晚这么久收起入口（服务端仍是时限的判官）。 */
const ACTION_CLOCK_MS = 30_000;
export function groupViewKey(userId: string | null, groupId: string) {
  return ["group-view", userId, groupId] as const;
}

export interface GroupConversation {
  /** loading = 读群资料；not-found = 群不存在 / 私密群对我不可见；error = 网络 / 服务错误。 */
  readonly status: "loading" | "ready" | "not-found" | "error";
  readonly group: GroupView | null;
  /** 我的角色（null = 访客，未加入）。以群资料为准，加入 / 退出后随之刷新。 */
  readonly role: GroupRole | null;
  /** 分片连接状态（列表可读不依赖它：断线期间照常显示，重连后补拉）。 */
  readonly live: GroupLiveStatus;
  /** 被处置撤权的原因（SIGLA-2305）：非 null 时连接已关、不再自动重连。 */
  readonly revoked: GroupRevokedFrame["reason"] | null;
  /** 正在看这个群的人数（成员 + 访客，5 秒节拍）；null = 还没连上过。 */
  readonly online: number | null;
  readonly channelId: string | null;
  /** 我看得到的频道（staff 频道只对 moderator 及以上出现，SIGLA-2308）。 */
  readonly channels: readonly GroupChannelView[];
  /** 切换正在看的频道；传 null 回到默认频道。 */
  readonly selectChannel: (channelId: string | null) => void;
  /**
   * 统一消息视图（ADR-0365，SIG-245 / SIG-246）：两壳群页都经它走统一界面；可做的操作按群角色 / 时限算好。
   */
  readonly thread: GroupChatThreadModel;
  /** 自动群里我是第一个加入的人（SIGLA-2298）：壳在群规下方显示「你是第一个人」。 */
  readonly firstToJoin: boolean;
  /** 当前频道的置顶（新→旧）。 */
  readonly pins: readonly GroupPinView[];
  readonly hasOlder: boolean;
  readonly loadingOlder: boolean;
  readonly loadOlder: () => void;
  /**
   * 成员才能发；正文不合规 / 不是成员 / 未就绪 → false。`replyToSeq` = 引用回复的目标；
   * `entities` = 输入框产出的 kernel entity（SIG-249，mention 落成群 wire）。
   */
  readonly send: (
    text: string,
    replyToSeq?: number | null,
    entities?: readonly Entity[],
    /** 已上传的图片（SIGLA-2294，≤ 4 张）：有图时正文可空。 */
    attachments?: readonly DmOutgoingAttachment[],
    /** 分享卡片（SIGLA-2295）：与正文 / 图片互斥。 */
    card?: DmCardInput | null,
  ) => boolean;
  /**
   * 上传一张已压缩的图片到当前频道（SIGLA-2294）：成功回票据，失败 / 不是成员回 null；
   * 被 CSAM 闸拒收回 {@link GROUP_IMAGE_UPLOAD_REJECTED}（SIGLA-2328，壳接着调 `rejectImage` 落失败行）。
   */
  readonly uploadImage: (
    input: DmImageUploadInput,
  ) => Promise<string | null | typeof GROUP_IMAGE_UPLOAD_REJECTED>;
  /** 图片被拒收：在当前频道落一条本地失败行（只带本地预览，只能 Delete）。 */
  readonly rejectImage: (preview: Omit<DmOutgoingAttachment, "token">) => void;
  readonly retry: (messageId: string) => void;
  readonly discard: (messageId: string) => void;
  /** 编辑 / 删除 / 表情 / 置顶：失败回拒绝码，成功 null（时限与权限都由服务端判）。 */
  readonly editMessage: (
    seq: number,
    draft: ChatDraft<DmOutgoingAttachment>,
  ) => Promise<GroupMessageActionError | null>;
  readonly unsendMessage: (seq: number) => Promise<GroupMessageActionError | null>;
  readonly toggleReaction: (seq: number, emoji: string) => Promise<GroupMessageActionError | null>;
  readonly pinMessage: (seq: number, pinned: boolean) => Promise<GroupMessageActionError | null>;
  /**
   * 群内处置（SIGLA-2305）：删消息 / 标待审 / 解除 / 禁言 / 移出 / 封禁 / 解封。权限由服务端判；
   * 失败回拒绝码（`FORBIDDEN` / `BAD_REQUEST` / …），成功 null。
   */
  readonly moderateMessage: (
    seq: number,
    action: "remove" | "hold" | "release",
    reason: GroupModerationReason,
  ) => Promise<GroupActionError | null>;
  readonly moderateMember: (
    userId: string,
    action: "timeout" | "untimeout" | "kick" | "ban" | "unban",
    options?: { readonly durationSeconds?: number; readonly reason?: GroupModerationReason },
  ) => Promise<GroupActionError | null>;
  /** 举报一条群消息（SIGLA-2306）：服务端冻结证据，重复提交幂等。 */
  readonly reportMessage: (
    seq: number,
    reason: ReportReason,
    detail?: string,
  ) => Promise<GroupActionError | null>;
  /** 举报群内一个用户（带群上下文，自建群 staff 可见）。 */
  readonly reportUser: (
    targetUserId: string,
    reason: ReportReason,
    detail?: string,
  ) => Promise<GroupActionError | null>;
  /** 举报一个群（只到运营队列）。 */
  readonly reportGroup: (reason: ReportReason, detail?: string) => Promise<GroupActionError | null>;
  /** 翻历史直到那条消息在本地（置顶跳转用）：找到了回消息 id，翻不到回 null。 */
  readonly jumpTo: (seq: number) => Promise<string | null>;
  /** 加入公开群；失败回错误码（`USERNAME_REQUIRED` / `GROUP_FULL` …），成功 null。 */
  readonly join: () => Promise<GroupActionError | null>;
  readonly leave: () => Promise<GroupActionError | null>;
  /** 同意当前版本的社区规则（ADR-0282 §8）：成功后刷新群视图，输入栏恢复可用。 */
  readonly acceptTerms: () => Promise<boolean>;
  readonly membershipPending: boolean;
  readonly reload: () => void;
}

const EMPTY_STATE: GroupConnectorState = {
  status: "connecting",
  role: undefined,
  heads: new Map(),
  online: null,
  pins: new Map(),
  revoked: null,
  notice: null,
  profileRevision: 0,
};
const EMPTY_STORE: ConversationStoreState<GroupMessageView, number> = {
  conversation: {
    syncState: "syncing",
    messages: [],
    hasOlder: false,
    version: null,
    cursorValid: true,
    readBoundary: null,
    readingAnchor: null,
    outbox: [],
  },
  connected: false,
  connector: null,
  loadingOlder: false,
};
const NOOP_SUBSCRIBE = () => () => undefined;
const EMPTY = () => EMPTY_STATE;
const EMPTY_CONVERSATION = () => EMPTY_STORE;

/** 失败码：服务端拒绝码，或网络 / 未知错误。 */
export type GroupActionError = GroupHttpError | "INTERNAL_ERROR";

function errorCodeOf(error: unknown): GroupActionError {
  return error instanceof GroupHttpFailure &&
    (GROUP_HTTP_ERRORS as readonly string[]).includes(error.code)
    ? (error.code as GroupHttpError)
    : "INTERNAL_ERROR";
}

export function useGroupConversation(
  session: { readonly userId: string } | null | undefined,
  groupId: string,
  demand: MarketDataDemand,
  /** 打开时落到的频道（ADR-0281 §1：上次看的频道；null = 默认频道）。 */
  preferredChannelId: string | null = null,
): GroupConversation {
  const runtime = useSocialRuntime();
  const groups = runtime.groups;
  const userId = session?.userId ?? null;
  const queryClient = useQueryClient();
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 群聊客户端是装配根注入的 runtime 常量，不是数据维度；实例不进 key。
  const view = useQuery({
    queryKey: groupViewKey(userId, groupId),
    queryFn: () => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.view(groupId);
    },
    enabled: groups !== null && groupId !== "",
    retry: false,
  });
  // 离线门（SIG-246）：视图拉不到时用上次成功的群视图兜底——整机断网冷启动也能进频道（消息由会话副本 hydration 提供）。
  // 🔒 快照只作展示、从不参与判定；线上拿到新视图就覆盖，登出 / 换账户随副本端口一起清。
  const snapshot = runtime.groupViewSnapshot;
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 快照端口是装配根注入的 runtime 常量，不是数据维度；实例不进 key。
  const snapshotView = useQuery({
    queryKey: ["group-view-snapshot", userId, groupId],
    queryFn: async () =>
      userId === null || snapshot === null ? null : snapshot.read(userId, groupId),
    enabled: snapshot !== null && userId !== null && groupId !== "" && view.isError,
    staleTime: Infinity,
    retry: false,
  });
  // 外部系统同步：拿到新视图就写回快照（不在 effect 里 setState）。
  useEffect(() => {
    if (userId === null || groupId === "" || snapshot === null || view.data === undefined) return;
    void snapshot.write(userId, groupId, view.data).catch(() => undefined);
  }, [userId, groupId, snapshot, view.data]);
  /** 视图 = 本次 HTTP 结果，拉不到时退回本机快照（只作展示）。 */
  const info = view.data ?? (view.isError ? (snapshotView.data ?? null) : null);
  const ready = info !== null;
  // 未登录访客（SIGLA-2297）：同一个连接器按 `guest` 槽缓存；公开群只读，加入 / 发言仍要登录。
  const connector = ready ? runtime.groupConnectorFor(userId ?? "guest", groupId) : null;
  const state = useSyncExternalStore(
    connector?.subscribe ?? NOOP_SUBSCRIBE,
    connector?.snapshot ?? EMPTY,
  );

  // 订阅外部系统（分片 WS）：群页在前台时连，离开 / 进后台断开。
  useEffect(() => {
    if (connector === null || !demand.data || info?.banned === true) return;
    connector.start();
    return () => connector.stop();
  }, [connector, demand.data, info?.banned]);

  const membership = useMutation({
    mutationFn: async (action: "join" | "leave") => {
      if (groups === null) throw new Error("group client missing");
      if (action === "join") await groups.http.join(groupId);
      else await groups.http.leave(groupId);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: groupViewKey(userId, groupId) }),
  });
  const runMembership = async (action: "join" | "leave") => {
    try {
      await membership.mutateAsync(action);
      return null;
    } catch (error) {
      return errorCodeOf(error);
    }
  };

  const channels = info?.channels ?? [];
  // 用户手动切频道（SIGLA-2308）；没切过 / 切到的频道已删 = 上次看的频道，再退默认频道。
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);
  const channelId =
    (
      channels.find((channel) => channel.channelId === selectedChannelId) ??
      channels.find((channel) => channel.channelId === preferredChannelId) ??
      channels.find((channel) => channel.isDefault) ??
      channels[0]
    )?.channelId ?? null;
  // 每个频道一份会话 store（ADR-0281 §1 / ADR-0365 §3）；访客也有一份（`guest` 槽），只读公开频道。
  const store: GroupStore | null =
    channelId === null
      ? null
      : conversationStoreFor<GroupMessageView, number>(userId ?? "guest", {
          source: "group",
          id: channelId,
        });
  const conversation = useSyncExternalStore(
    store?.subscribe ?? NOOP_SUBSCRIBE,
    store?.getState ?? EMPTY_CONVERSATION,
  );

  // 告诉分片正在看哪个频道（外部系统同步）：只对它收全文，其它频道只收 head。
  useEffect(() => {
    if (connector !== null && channelId !== null) connector.watch(channelId);
  }, [connector, channelId]);

  // 订阅外部系统（会话同步）：频道在前台时把分片帧接进 store，离开 / 进后台断开。
  useEffect(() => {
    if (store === null || connector === null || channelId === null || !demand.data) return;
    if (info?.banned === true) return;
    return startGroupConversation(store, connector, channelId);
  }, [store, connector, channelId, demand.data, info?.banned]);

  const role = info?.myRole ?? null;
  const pins = channelId === null ? [] : (state.pins.get(channelId) ?? []);
  // 处置通知实时到达（SIGLA-2305）：刷新群视图，把通知列表与封禁 / 禁言态拉成最新。
  const noticeId = state.notice?.noticeId ?? null;
  useEffect(() => {
    if (noticeId === null || userId === null) return;
    void queryClient.invalidateQueries({ queryKey: groupViewKey(userId, groupId) });
  }, [noticeId, userId, groupId, queryClient]);
  // 被撤权（封禁 / 移出 / 社交撤权）：连接已关，群视图也要拉到最新（封禁页 / 只读态）。
  const revoked = state.revoked;
  useEffect(() => {
    if (revoked === null || userId === null) return;
    void queryClient.invalidateQueries({ queryKey: groupViewKey(userId, groupId) });
  }, [revoked, userId, groupId, queryClient]);
  // 群资料 / 频道表 / 角色变更（SIGLA-2308）：在线收到推送就重拉群视图与成员列表，
  // 成员数、名称、频道与角色实时更新（别人的任免 / 转让不必等重开面板）。
  const profileRevision = state.profileRevision;
  useEffect(() => {
    if (profileRevision === 0) return;
    void queryClient.invalidateQueries({ queryKey: groupViewKey(userId, groupId) });
    void queryClient.invalidateQueries({ queryKey: ["group-members", groupId] });
  }, [profileRevision, userId, groupId, queryClient]);
  const pendingShare = usePendingDmCardForGroup(groupId);
  const chatItems =
    store === null
      ? []
      : groupChatMessagesOf(conversation, {
          selfId: userId ?? "",
          groupId,
          rules: info?.rules ?? null,
        });
  // `actionsOf` 在渲染期调用：编辑时限按这只低频时钟判，不在渲染里读 `Date.now()`。
  const [actionClock, setActionClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setActionClock(Date.now()), ACTION_CLOCK_MS);
    return () => clearInterval(timer);
  }, []);

  // 看着频道（前台 + 已连上）时阅读推进到最新一条：同步到本人收件箱的已读游标（外部系统，ADR-0281 §3）。
  const latestId = conversation.conversation.messages.at(-1)?.id ?? null;
  useEffect(() => {
    if (store === null || latestId === null || !conversation.connected || !demand.data) return;
    void markConversationRead(store, latestId);
  }, [store, latestId, conversation.connected, demand.data]);

  // 分享选择器选中这个群后（SIGLA-2295）：等连接就绪、本人是成员，就把卡片发出（取一次即删）。
  useEffect(() => {
    if (pendingShare === null || !ready) return;
    if (connector === null || store === null || channelId === null || role === null) {
      dropDmCardForGroup(groupId);
      return;
    }
    if (state.status !== "live") return;
    const card = takeDmCardForGroup(groupId);
    if (card !== null)
      sendGroupMessage(store, connector, channelId, {
        messageId: newUlid(),
        text: "",
        card,
        queuedAt: Date.now(),
      });
  }, [pendingShare, ready, connector, store, channelId, role, state.status, groupId]);

  const chatRole = role;
  const canModerate = info?.canModerate ?? (chatRole !== null && isGroupStaff(chatRole));
  const seqOf = (messageId: string) =>
    chatItems.find((message) => message.id === messageId)?.seq ?? null;
  const thread: GroupChatThreadModel = {
    items: chatItems,
    syncState: conversation.conversation.syncState,
    isEmpty:
      isEmptyConversation({
        syncState: conversation.conversation.syncState,
        messageCount: conversation.conversation.messages.length,
        hasOlder: conversation.conversation.hasOlder,
      }) && conversation.conversation.outbox.length === 0,
    hasOlder: conversation.conversation.hasOlder,
    loadingOlder: conversation.loadingOlder,
    readBoundary: conversation.conversation.readBoundary,
    unreadRule: groupChatUnreadRuleFor(userId ?? ""),
    loadOlder: () => {
      if (store !== null) void loadOlderConversation(store);
    },
    actionsOf: (message) =>
      groupChatActionsOf(message, {
        selfId: userId ?? "",
        nowMs: actionClock,
        role: chatRole,
        signedIn: userId !== null,
        canModerate,
      }),
    send: (draft) => {
      if (store === null || connector === null || channelId === null || role === null) return false;
      return sendGroupMessage(store, connector, channelId, {
        messageId: newUlid(),
        text: draft.text,
        replyToSeq:
          draft.replyToId === undefined || draft.replyToId === null ? null : seqOf(draft.replyToId),
        entities: draft.entities ?? [],
        ...(draft.attachments === undefined ? {} : { attachments: draft.attachments }),
        // eslint-disable-next-line react-hooks/purity -- 入队时刻在发送动作里当场取（与私信同一写法），不在渲染期执行
        queuedAt: Date.now(),
      });
    },
    react: (messageId, emoji) => {
      const seq = seqOf(messageId);
      if (seq === null) return Promise.resolve("MESSAGE_NOT_FOUND");
      if (connector === null || channelId === null || userId === null)
        return Promise.resolve("INTERNAL_ERROR");
      const message = conversation.conversation.messages.find((candidate) => candidate.seq === seq);
      const active =
        message !== undefined &&
        !message.reactions.some(
          (reaction) => reaction.emoji === emoji && reaction.userIds.includes(userId),
        );
      return connector.react(channelId, seq, emoji, active);
    },
    edit: (messageId, draft) => {
      const seq = seqOf(messageId);
      if (seq === null) return Promise.resolve("MESSAGE_NOT_FOUND");
      if (connector === null || channelId === null) return Promise.resolve("INTERNAL_ERROR");
      return connector.edit(channelId, seq, draft);
    },
    remove: (messageId) => {
      const seq = seqOf(messageId);
      if (seq === null) return Promise.resolve("MESSAGE_NOT_FOUND");
      if (connector === null || channelId === null) return Promise.resolve("INTERNAL_ERROR");
      return connector.unsend(channelId, seq);
    },
    retry: (messageId) => {
      if (store === null || connector === null || channelId === null) return;
      retryGroupOutgoing(store, connector, channelId, messageId);
    },
    discard: (messageId) => {
      if (store === null) return;
      discardGroupOutgoing(store, messageId);
    },
  };

  return {
    status: ready
      ? "ready"
      : view.isError
        ? view.error instanceof GroupHttpFailure && view.error.status === 404
          ? "not-found"
          : "error"
        : "loading",
    group: info,
    role,
    live: state.status,
    revoked: state.revoked,
    online: state.online,
    channelId,
    channels,
    selectChannel: setSelectedChannelId,
    thread,
    firstToJoin: info !== null && isFirstAutoGroupMember(info, chatItems),
    pins,
    hasOlder: conversation.conversation.hasOlder,
    loadingOlder: conversation.loadingOlder,
    loadOlder: () => {
      if (store !== null) void loadOlderConversation(store);
    },
    send: (text, replyToSeq = null, entities = [], attachments = [], card = null) => {
      if (store === null || connector === null || channelId === null || role === null) return false;
      return sendGroupMessage(store, connector, channelId, {
        messageId: newUlid(),
        text,
        replyToSeq,
        entities,
        attachments,
        card,
        queuedAt: Date.now(),
      });
    },
    uploadImage: async (input) => {
      if (groups === null || channelId === null || role === null) return null;
      try {
        return (await groups.media.upload(groupId, channelId, input)).token;
      } catch (error) {
        return error instanceof GroupHttpFailure && error.code === GROUP_IMAGE_REJECTED
          ? GROUP_IMAGE_UPLOAD_REJECTED
          : null;
      }
    },
    rejectImage: (preview) => {
      if (store === null) return;
      rejectGroupImage(store, {
        messageId: newUlid(),
        attachments: [{ ...preview, token: "" }],
        queuedAt: Date.now(),
      });
    },
    retry: (messageId) => {
      if (store === null || connector === null || channelId === null) return;
      retryGroupOutgoing(store, connector, channelId, messageId);
    },
    discard: (messageId) => {
      if (store === null) return;
      discardGroupOutgoing(store, messageId);
    },
    editMessage: (seq, draft) => {
      if (connector === null || channelId === null) return Promise.resolve("INTERNAL_ERROR");
      return connector.edit(channelId, seq, draft);
    },
    unsendMessage: (seq) => {
      if (connector === null || channelId === null) return Promise.resolve("INTERNAL_ERROR");
      return connector.unsend(channelId, seq);
    },
    toggleReaction: (seq, emoji) => {
      if (connector === null || channelId === null || userId === null)
        return Promise.resolve("INTERNAL_ERROR");
      const message = conversation.conversation.messages.find((candidate) => candidate.seq === seq);
      const active =
        message !== undefined &&
        !message.reactions.some(
          (reaction) => reaction.emoji === emoji && reaction.userIds.includes(userId),
        );
      return connector.react(channelId, seq, emoji, active);
    },
    pinMessage: (seq, pinned) => {
      if (connector === null || channelId === null) return Promise.resolve("INTERNAL_ERROR");
      return connector.pin(channelId, seq, pinned);
    },
    moderateMessage: async (seq, action, reason) => {
      if (groups === null || channelId === null) return "INTERNAL_ERROR";
      try {
        await groups.http.moderateMessage(groupId, channelId, seq, { action, reason });
        return null;
      } catch (error) {
        return errorCodeOf(error);
      }
    },
    moderateMember: async (targetUserId, action, options = {}) => {
      if (groups === null) return "INTERNAL_ERROR";
      try {
        await groups.http.moderateMember(groupId, targetUserId, {
          action,
          reason: options.reason ?? "other",
          ...(options.durationSeconds === undefined
            ? {}
            : { durationSeconds: options.durationSeconds }),
        });
        return null;
      } catch (error) {
        return errorCodeOf(error);
      }
    },
    reportMessage: async (seq, reason, detail) => {
      if (groups === null || channelId === null) return "INTERNAL_ERROR";
      try {
        await groups.http.reportMessage(groupId, channelId, seq, {
          reason,
          ...(detail === undefined ? {} : { detail }),
        });
        return null;
      } catch (error) {
        return errorCodeOf(error);
      }
    },
    reportUser: async (targetUserId, reason, detail) => {
      if (groups === null) return "INTERNAL_ERROR";
      try {
        await groups.http.reportUser(groupId, targetUserId, {
          reason,
          ...(detail === undefined ? {} : { detail }),
        });
        return null;
      } catch (error) {
        return errorCodeOf(error);
      }
    },
    reportGroup: async (reason, detail) => {
      if (groups === null) return "INTERNAL_ERROR";
      try {
        await groups.http.reportGroup(groupId, {
          reason,
          ...(detail === undefined ? {} : { detail }),
        });
        return null;
      } catch (error) {
        return errorCodeOf(error);
      }
    },
    jumpTo: async (seq) => {
      if (store === null) return null;
      for (let page = 0; page < 40; page += 1) {
        const found =
          store.getState().conversation.messages.find((message) => message.seq === seq) ?? null;
        if (found !== null) return found.id;
        if (!store.getState().conversation.hasOlder) return null;
        const outcome = await loadOlderConversation(store);
        if (outcome !== "loaded") return null;
      }
      return null;
    },
    join: () => runMembership("join"),
    leave: () => runMembership("leave"),
    acceptTerms: async () => {
      const dmClient = runtime.dm;
      if (dmClient === null) return false;
      try {
        await dmClient.http.acceptTerms();
        // 成员行的同意镜像在领票时刷新（ADR-0282 §3 §8）：重连一次拿新票据，否则发送仍按旧快照拒。
        connector?.stop();
        connector?.start();
        await queryClient.invalidateQueries({ queryKey: groupViewKey(userId, groupId) });
        return true;
      } catch {
        return false;
      }
    },
    membershipPending: membership.isPending,
    reload: () => void view.refetch(),
  };
}

/** 建自建群（公开 / 私密）：成功回群 ID，失败回错误码。 */
export function useCreateGroup(): {
  readonly create: (
    name: string,
    options?: { readonly visibility?: "public" | "private"; readonly approvalRequired?: boolean },
  ) => Promise<{ readonly groupId: string } | { readonly error: GroupActionError }>;
  readonly pending: boolean;
} {
  const { groups } = useSocialRuntime();
  const mutation = useMutation({
    mutationFn: (input: {
      name: string;
      visibility?: "public" | "private";
      approvalRequired?: boolean;
    }) => {
      if (groups === null) throw new Error("group client missing");
      return groups.http.create(input.name, {
        ...(input.visibility === undefined ? {} : { visibility: input.visibility }),
        ...(input.approvalRequired === undefined
          ? {}
          : { approvalRequired: input.approvalRequired }),
      });
    },
  });
  return {
    create: async (name, options) => {
      try {
        return {
          groupId: (await mutation.mutateAsync({ name, ...options })).groupId,
        };
      } catch (error) {
        return { error: errorCodeOf(error) };
      }
    },
    pending: mutation.isPending,
  };
}
