// 与某人的私信会话（ADR-0252 §11 / §16 / §17）：先 open（幂等 get-or-create 拿会话 ID）→ 会话 WS 同步进
// `@sigla/conversation-store` 的会话 store → 发送走包内待发送队列（乐观 pending，ack / 回显确认，失败挡队尾、重连按序续发）。
// 看着会话时把最新一条对方消息标已读（收件箱未读随之清零）。
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";

import {
  trimComposerDoc,
  type ChatDraft,
  type ChatThreadModel,
  type Entity,
} from "@sigla/chat-kernel";
import {
  conversationStoreFor,
  dropOutgoing,
  isEmptyConversation,
  loadOlderConversation,
  markConversationRead,
  retryOutgoing,
  type ConversationStoreState,
  type ConversationSyncState,
} from "@sigla/conversation-store";
import { newUlid, type MarketDataDemand } from "@sigla/shared-kernel";

import {
  directChatActionsOf,
  directChatMessagesOf,
  directChatUnreadRuleFor,
} from "../../application/dm/directChatView";
import { dmOpenKey } from "../../application/dm/dmOpenKey";
import {
  resumeDirectOutgoing,
  sendDirectCard,
  sendDirectText,
  type DmOutgoingAttachment,
  type DmStore,
} from "../../application/dm/dmOutgoing";
import {
  dmMembersFromOpenMode,
  dmRequestStateOf,
  NO_DM_REQUEST,
  type DmMembersView,
  type DmRequestState,
} from "../../application/dm/dmRequestState";
import {
  DmRequestBlockedError,
  DmRpcFailure,
  DmTermsRequiredError,
  DmUnavailableError,
  type DmRequestAction,
} from "../../application/ports/dmTransport";
import type { DmCardInput } from "../../domain/dm/dmCard";
import { dmWireEntitiesOf } from "../../domain/dm/dmEntities";
import type { DmImageMime } from "../../domain/dm/dmMedia";
import { dmSecretBlockMessage } from "../../domain/dm/dmSecretScan";
import type { ReportReason } from "../../domain/social.types";
import type { ChannelMessageView } from "../../domain/value-objects/channelSyncProtocol";
import type { DmRpcError } from "../../domain/value-objects/dmProtocol";
import { useSocialRuntime } from "../socialRuntime";
import { channelConversationKey } from "./DirectConversationConnector";
import { startDirectConversation } from "./directConversationSync";
import { dropDmCardForPeer, takeDmCardForPeer, usePendingDmCardForPeer } from "./dmCardShare";

export interface DirectConversation {
  /**
   * opening = 在 open；terms-required = 首次使用私信，先同意社区规则（SIGLA-2147）；unavailable = 不能私信
   *（不说明原因）；request-blocked = 发请求门槛未满 / 今日额度用尽（`blockedReason` 说清哪一条，SIGLA-2138）；
   * error = 网络 / 服务错误。
   */
  readonly status:
    "opening" | "ready" | "terms-required" | "unavailable" | "request-blocked" | "error";
  /** request-blocked 的原因：gate = 用户名不满 24 小时且没成交；quota = 今日请求额度用尽。 */
  readonly blockedReason: "gate" | "quota" | null;
  /** 对方已注销：只读会话，历史照常可看，输入 / 编辑 / 表情都不可用（SIGLA-2141）。 */
  readonly readOnly: boolean;
  readonly conversationId: string | null;
  /** 统一消息视图（ADR-0365，SIG-243 / SIG-246）：两壳私信页都经它走统一界面；写操作按消息 id 寻址。 */
  readonly thread: ChatThreadModel<number, DmOutgoingAttachment>;
  readonly syncState: ConversationSyncState;
  readonly isEmpty: boolean;
  readonly hasOlder: boolean;
  readonly loadingOlder: boolean;
  readonly readBoundary: number | null;
  /** 对方读到哪（已读回执对等过滤后的结果）；null = 不可见 / 未同步。 */
  readonly peerRead: { readonly seq: number; readonly at: string | null } | null;
  /** 对方正在输入（TTL 30 秒，过期自动消失）。 */
  readonly peerTyping: boolean;
  /** 消息请求的呈现状态（收到的请求 / 发出的请求 / 输入栏是否锁住）。 */
  readonly request: DmRequestState;
  /** 收件人接受 / 删除请求；成功 true，失败（离线 / 已不是请求）false。 */
  readonly respondToRequest: (action: DmRequestAction) => Promise<boolean>;
  /** 同意社区规则并重试 open（status = terms-required 时用）；成功 true。 */
  readonly acceptTerms: () => Promise<boolean>;
  /** 重试 open（网络 / 服务错误后由「Try again」触发）。 */
  readonly reload: () => void;
  /** 举报一条消息（SIGLA-2147）：成功 true；离线 / 已撤回 false。 */
  readonly reportMessage: (
    messageId: string,
    reason: ReportReason,
    detail?: string,
  ) => Promise<boolean>;
  /** 举报对方账户（SIGLA-2148 定稿：头部菜单 Report @handle…）。成功 true。 */
  readonly reportUser: (reason: ReportReason, detail?: string) => Promise<boolean>;
  readonly loadOlder: () => void;
  /** 入队并发送；空白正文且没有图片 / 会话未就绪 / 请求那一条已用掉返回 false。`replyToSeq` = 引用回复的目标。 */
  readonly send: (
    text: string,
    replyToSeq?: number,
    attachments?: readonly DmOutgoingAttachment[],
    entities?: readonly Entity[],
  ) => boolean;
  /** 入队一张分享卡片（SIGLA-2145）；会话未就绪 / 请求锁定 / 只读 → false。 */
  readonly shareCard: (card: DmCardInput) => boolean;
  /**
   * 上传一张已压缩去 EXIF 的图片（SIGLA-2144），返回发送用的票据；失败 null。
   * 只有会话可写（非只读、非请求锁定）时才上传，避免白传对象。
   */
  readonly uploadImage: (input: {
    readonly blob: Blob;
    readonly mime: DmImageMime;
    readonly width: number | null;
    readonly height: number | null;
  }) => Promise<string | null>;
  readonly retry: (messageId: string) => void;
  /** 删掉一条「未送达」（只删本地的失败记录，不碰服务端；对齐撤回 / 清空的口径）。 */
  readonly deleteUndelivered: (messageId: string) => void;
  /** 编辑自己 15 分钟内的一条（服务端判定时限）；成功 null，失败回错误码（超时 / 不是自己的 / 离线）。 */
  readonly editMessage: (
    seq: number,
    draft: ChatDraft<DmOutgoingAttachment>,
  ) => Promise<DmRpcError | null>;
  /** 撤回自己 15 分钟内的一条；成功 null。 */
  readonly unsendMessage: (seq: number) => Promise<DmRpcError | null>;
  /** 加 / 取消一条表情（我加过 → 取消）；成功 null。 */
  readonly toggleReaction: (seq: number, emoji: string) => Promise<DmRpcError | null>;
  /** 广播本成员的输入态（主动节流；空草稿 / 发送后传 false）。 */
  readonly setTyping: (active: boolean) => void;
}

/** 操作时限（15 分钟编辑 / 撤回）的时钟粒度：到点后最多晚这么久收起入口（服务端仍是时限的判官）。 */
const ACTION_CLOCK_MS = 30_000;

/** 输入态最多每 2 秒发一次真帧（对端 TTL 30 秒，足够连续输入）。 */
const TYPING_THROTTLE_MS = 2_000;

const EMPTY_STATE: ConversationStoreState<ChannelMessageView, number> = {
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

export function useDirectConversation(
  session: { readonly userId: string } | null | undefined,
  peerId: string,
  demand: MarketDataDemand,
): DirectConversation {
  const { dm } = useSocialRuntime();
  const userId = session?.userId ?? null;
  // open 是幂等 get-or-create（双方都没发言前不进任何人的列表），按「我 × 对方」缓存。
  // eslint-disable-next-line @tanstack/query/exhaustive-deps -- 私信客户端是装配根注入的 runtime 常量，不是数据维度；实例不进 key。
  const opened = useQuery({
    queryKey: dmOpenKey(userId, peerId),
    queryFn: () => {
      if (dm === null) throw new Error("dm client missing");
      return dm.http.open(peerId);
    },
    enabled: dm !== null && userId !== null && peerId !== "" && userId !== peerId,
    staleTime: Infinity,
    retry: false,
  });
  const conversationId = opened.data?.conversationId ?? null;
  const store: DmStore | null =
    userId !== null && conversationId !== null
      ? conversationStoreFor<ChannelMessageView, number>(
          userId,
          channelConversationKey("dm", conversationId),
        )
      : null;
  const state = useSyncExternalStore(store?.subscribe ?? NOOP_SUBSCRIBE, store?.getState ?? EMPTY);

  // 订阅外部系统（会话 WS）：连上 / 重连时按序续发队列。
  useEffect(() => {
    if (store === null || dm === null || conversationId === null || !demand.data) return;
    return startDirectConversation(store, dm.conversations, conversationId);
  }, [store, dm, conversationId, demand.data]);

  const latestInbound = state.conversation.messages.findLast(
    (message) => message.senderId !== userId,
  );
  const latestInboundId = latestInbound?.id ?? null;
  // 看着会话（前台 + 已连上）时阅读推进到最新一条对方消息：同步到服务端已读游标（外部系统）。
  useEffect(() => {
    if (store === null || latestInboundId === null || !state.connected || !demand.data) return;
    void markConversationRead(store, latestInboundId);
  }, [store, latestInboundId, state.connected, demand.data]);

  // 已读回执 / 正在输入：临时帧不进 conversation store，只在这里订阅（外部系统的另一条边）。
  const [peerRead, setPeerRead] = useState<{ seq: number; at: string | null } | null>(null);
  const [typingUntil, setTypingUntil] = useState<number | null>(null);
  const [members, setMembers] = useState<DmMembersView | null>(null);
  useEffect(() => {
    if (dm === null || conversationId === null || userId === null || !demand.data)
      return () => undefined;
    const stop = dm.conversations.observe(conversationId, {
      onMembers: (frame) => setMembers({ self: frame.self, peer: frame.peer }),
      onRead: (frame) => {
        if (frame.userId === userId) return;
        setPeerRead(frame.visible ? { seq: frame.seq, at: frame.at } : null);
      },
      onTyping: (frame) => {
        if (frame.userId === userId) return;
        if (!frame.typing || frame.expiresAt === null) {
          setTypingUntil(null);
          return;
        }
        const until = Date.parse(frame.expiresAt);
        setTypingUntil(Number.isFinite(until) && until > Date.now() ? until : null);
      },
    });
    return () => stop();
  }, [dm, conversationId, userId, demand.data]);
  // TTL 到点自己消失；服务端在「发出消息 / 断开」时也会广播 false。
  useEffect(() => {
    if (typingUntil === null) return;
    const timer = setTimeout(() => setTypingUntil(null), Math.max(0, typingUntil - Date.now()));
    return () => clearTimeout(timer);
  }, [typingUntil]);

  // 成员帧到之前先按 open 的结果判断「我发出的是不是请求」（open 答的就是会话 DO 里的成员状态）。
  const membersView =
    members ?? (opened.data === undefined ? null : dmMembersFromOpenMode(opened.data.mode));
  const hasSent = state.conversation.messages.some((message) => message.senderId === userId);
  const request =
    userId === null
      ? NO_DM_REQUEST
      : dmRequestStateOf(
          membersView,
          hasSent || state.conversation.outbox.length > 0,
          opened.data?.sharedGroup === true,
        );

  // 分享入口选中这个会话后：卡片先排队，等 open / WS 就绪再入发送队列；请求锁定 / 只读直接丢弃。
  const pendingShare = usePendingDmCardForPeer(peerId);
  const shareLocked = request.sendLocked || opened.data?.readOnly === true;
  useEffect(() => {
    if (pendingShare === null) return;
    if (store === null || dm === null || conversationId === null) return;
    if (shareLocked) {
      dropDmCardForPeer(peerId);
      return;
    }
    const card = takeDmCardForPeer(peerId);
    if (card === null) return;
    sendDirectCard(store, dm.conversations, conversationId, {
      messageId: newUlid(),
      card,
      queuedAt: Date.now(),
    });
  }, [pendingShare, store, dm, conversationId, peerId, shareLocked]);

  // `actionsOf` 在渲染期调用：时限按这只低频时钟判，不在渲染里读 `Date.now()`。
  const [actionClock, setActionClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setActionClock(Date.now()), ACTION_CLOCK_MS);
    return () => clearInterval(timer);
  }, []);

  const typingSentAt = useRef(0);
  const setTyping = (active: boolean) => {
    if (dm === null || conversationId === null) return;
    if (!active) {
      if (typingSentAt.current === 0) return;
      typingSentAt.current = 0;
      void dm.conversations.setTyping(conversationId, false).catch(() => undefined);
      return;
    }
    const now = Date.now();
    if (now - typingSentAt.current < TYPING_THROTTLE_MS) return;
    typingSentAt.current = now;
    void dm.conversations.setTyping(conversationId, true).catch(() => undefined);
  };

  const readOnly = opened.data?.readOnly === true;
  const chatItems =
    userId === null
      ? []
      : directChatMessagesOf(state, {
          selfId: userId,
          linksEnabled: !request.incoming && !request.outgoing,
        });
  const seqOf = (messageId: string) =>
    chatItems.find((message) => message.id === messageId)?.seq ?? null;

  const conversation: Omit<DirectConversation, "thread"> = {
    status:
      opened.data !== undefined
        ? "ready"
        : opened.isError
          ? opened.error instanceof DmTermsRequiredError
            ? "terms-required"
            : opened.error instanceof DmRequestBlockedError
              ? "request-blocked"
              : opened.error instanceof DmUnavailableError
                ? "unavailable"
                : "error"
          : "opening",
    blockedReason: opened.error instanceof DmRequestBlockedError ? opened.error.reason : null,
    readOnly: opened.data?.readOnly === true,
    conversationId,
    syncState: state.conversation.syncState,
    isEmpty:
      isEmptyConversation({
        syncState: state.conversation.syncState,
        messageCount: state.conversation.messages.length,
        hasOlder: state.conversation.hasOlder,
      }) && state.conversation.outbox.length === 0,
    hasOlder: state.conversation.hasOlder,
    loadingOlder: state.loadingOlder,
    readBoundary: state.conversation.readBoundary,
    peerRead,
    peerTyping: typingUntil !== null,
    request,
    respondToRequest: async (action) => {
      if (dm === null || conversationId === null) return false;
      try {
        await dm.conversations.respondToRequest(conversationId, action);
        return true;
      } catch {
        return false;
      }
    },
    acceptTerms: async () => {
      if (dm === null) return false;
      try {
        await dm.http.acceptTerms();
        await opened.refetch();
        return true;
      } catch {
        return false;
      }
    },
    reload: () => {
      void opened.refetch();
    },
    reportMessage: async (messageId, reason, detail) => {
      if (dm === null || conversationId === null) return false;
      try {
        await dm.http.reportMessage(conversationId, messageId, reason, detail);
        return true;
      } catch {
        return false;
      }
    },
    reportUser: async (reason, detail) => {
      if (dm === null) return false;
      try {
        await dm.http.reportUser(peerId, reason, detail);
        return true;
      } catch {
        return false;
      }
    },
    loadOlder: () => {
      if (store !== null) void loadOlderConversation(store);
    },
    send: (text, replyToSeq, attachments, entities) => {
      if (
        store === null ||
        dm === null ||
        conversationId === null ||
        request.sendLocked ||
        opened.data?.readOnly === true
      )
        return false;
      // 引用目标在打字期间被撤回了：退回普通消息（服务端会拒已撤回的引用，不要让它卡在队列里重试）。
      const target =
        replyToSeq === undefined
          ? null
          : (state.conversation.messages.find(
              (message) => message.seq === replyToSeq && message.deletedAt === null,
            ) ?? null);
      const queued = sendDirectText(store, dm.conversations, conversationId, {
        messageId: newUlid(),
        text,
        replyToSeq: target?.seq ?? null,
        ...(attachments === undefined ? {} : { attachments }),
        ...(entities === undefined ? {} : { entities }),
        queuedAt: Date.now(),
      });
      if (queued) setTyping(false);
      return queued;
    },
    shareCard: (card) => {
      if (
        store === null ||
        dm === null ||
        conversationId === null ||
        request.sendLocked ||
        opened.data?.readOnly === true
      )
        return false;
      sendDirectCard(store, dm.conversations, conversationId, {
        messageId: newUlid(),
        card,
        queuedAt: Date.now(),
      });
      return true;
    },
    uploadImage: async (input) => {
      if (dm === null || conversationId === null || request.sendLocked || opened.data?.readOnly)
        return null;
      try {
        return (await dm.media.upload(conversationId, input)).token;
      } catch {
        return null;
      }
    },
    editMessage: async (seq, draft) => {
      if (dm === null || conversationId === null) return "INTERNAL_ERROR";
      // 编辑与发送同一口径：先 trim 正文并把实体区间一起平移（SIG-255）。
      const trimmed = trimComposerDoc({ text: draft.text, entities: draft.entities ?? [] });
      // 编辑同样不能绕过密钥拦截（SIGLA-2146）：先在本机挡住，服务端也有同一道。
      if (dmSecretBlockMessage(trimmed.text)) return "SECRET_IN_MESSAGE";
      const entities = dmWireEntitiesOf(trimmed.entities);
      try {
        await dm.conversations.edit(conversationId, {
          seq,
          body: trimmed.text,
          ...(entities.length === 0 ? {} : { entities }),
        });
        return null;
      } catch (error) {
        return error instanceof DmRpcFailure ? error.code : "INTERNAL_ERROR";
      }
    },
    unsendMessage: async (seq) => {
      if (dm === null || conversationId === null) return "INTERNAL_ERROR";
      try {
        await dm.conversations.unsend(conversationId, { seq });
        return null;
      } catch (error) {
        return error instanceof DmRpcFailure ? error.code : "INTERNAL_ERROR";
      }
    },
    toggleReaction: async (seq, emoji) => {
      if (dm === null || conversationId === null || userId === null) return "INTERNAL_ERROR";
      const message = state.conversation.messages.find((candidate) => candidate.seq === seq);
      const active =
        message !== undefined &&
        !message.reactions.some(
          (reaction) => reaction.emoji === emoji && reaction.userIds.includes(userId),
        );
      try {
        await dm.conversations.react(conversationId, { seq, emoji, active });
        return null;
      } catch (error) {
        return error instanceof DmRpcFailure ? error.code : "INTERNAL_ERROR";
      }
    },
    retry: (messageId) => {
      if (store === null || dm === null || conversationId === null) return;
      retryOutgoing(store, messageId);
      resumeDirectOutgoing(store, dm.conversations, conversationId);
    },
    deleteUndelivered: (messageId) => {
      if (store === null) return;
      dropOutgoing(store, messageId);
    },
    setTyping,
  };
  const withSeq = async (
    messageId: string,
    run: (seq: number) => Promise<DmRpcError | null>,
  ): Promise<DmRpcError | null> => {
    const seq = seqOf(messageId);
    return seq === null ? "MESSAGE_NOT_FOUND" : run(seq);
  };
  const thread: DirectConversation["thread"] = {
    items: chatItems,
    syncState: conversation.syncState,
    isEmpty: conversation.isEmpty,
    hasOlder: conversation.hasOlder,
    loadingOlder: conversation.loadingOlder,
    readBoundary: conversation.readBoundary,
    unreadRule: directChatUnreadRuleFor(userId ?? ""),
    loadOlder: conversation.loadOlder,
    actionsOf: (message) =>
      userId === null
        ? []
        : directChatActionsOf(message, {
            selfId: userId,
            nowMs: actionClock,
            readOnly,
            sendLocked: request.sendLocked,
          }),
    send: (draft) =>
      conversation.send(
        draft.text,
        (draft.replyToId === undefined || draft.replyToId === null
          ? null
          : seqOf(draft.replyToId)) ?? undefined,
        draft.attachments,
        draft.entities,
      ),
    react: (messageId, emoji) =>
      withSeq(messageId, (seq) => conversation.toggleReaction(seq, emoji)),
    edit: (messageId, draft) => withSeq(messageId, (seq) => conversation.editMessage(seq, draft)),
    remove: (messageId) => withSeq(messageId, (seq) => conversation.unsendMessage(seq)),
    retry: conversation.retry,
    discard: conversation.deleteUndelivered,
  };
  return { ...conversation, thread };
}
