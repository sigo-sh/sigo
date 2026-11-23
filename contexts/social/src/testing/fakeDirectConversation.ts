// `@sigla/social/testing`：内存假私信（SIGLA-2134）。一个会话 DO + 每成员一个收件箱 DO，都跑真 schema（`node:sqlite`）与真用例
//（`application/dm` / `application/inbox`）；只有传输是假的：`open` 直接回调、写入后同步推帧、outbox 由 `deliver()` 手动投递。
// headless 连接器契约测试（待发送队列、收件箱续传）跑在它上面，线上换真 WS 时判定代码不变。
import {
  acceptDirectRequest,
  clearDirectHistory,
  completeDmMediaUpload,
  createDmMediaUpload,
  deleteDirectRequest,
  directMemberOf,
  directMembersViewOf,
  DmError,
  markDirectRead,
  openDirectConversationMember,
  peerReadStateOf,
  sendDirectMessage,
} from "../application/dm/directConversation";
import {
  editDirectMessage,
  reactToDirectMessage,
  unsendDirectMessage,
} from "../application/dm/dmMessageActions";
import { InboxActionError, setInboxMuted, setInboxPinned } from "../application/inbox/inboxActions";
import { applyInboxUpdate, planInboxSync } from "../application/inbox/inboxProjection";
import type { ChannelSyncSink } from "../application/ports/channelSyncTransport";
import {
  DmOfflineError,
  DmRpcFailure,
  InboxRpcFailure,
  type DmConversationTransport,
  type DmPresenceListener,
  type InboxConnection,
  type InboxSyncSink,
  type InboxTransport,
  type SocialDmClient,
} from "../application/ports/dmTransport";
import { loadOlderChannelMessages, planChannelSync } from "../application/sync/channelSync";
import { directPairOf } from "../domain/dm/directConversation";
import {
  CHANNEL_DELTA_FRAME,
  type ChannelMessageView,
} from "../domain/value-objects/channelSyncProtocol";
import {
  DM_MEMBERS_FRAME,
  DM_READ_FRAME,
  DM_TYPING_FRAME,
  DM_TYPING_TTL_MS,
  INBOX_DELTA_FRAME,
  type DmMembersFrame,
  type DmReadFrame,
  type DmRpcError,
  type DmTypingFrame,
  type InboxRpcMethod,
} from "../domain/value-objects/dmProtocol";
import { readChannelHead } from "../infrastructure/sqlite/channelHead";
import { INBOX_SCHEMA_MIGRATIONS } from "../infrastructure/sqlite/inbox/inboxMigrations";
import { migrateChannelSchema } from "../infrastructure/sqlite/migrate";
import { CHANNEL_SCHEMA_MIGRATIONS } from "../infrastructure/sqlite/migrations";
import type { ChannelStorage } from "../infrastructure/sqlite/sqlStorage";
import { ackDmFanout, dueDmFanouts, failDmFanout } from "./dmOutboxProbe";
import { createNodeSqliteStorage } from "./nodeSqliteStorage";

export interface FakeDirectConversation {
  readonly conversationId: string;
  /** 以某个成员的身份拿到私信客户端（HTTP open 恒返回这个会话）。 */
  readonly clientFor: (userId: string) => SocialDmClient;
  /** 投递 outbox 到收件箱（线上是 DO alarm）。`unreachable` 里的收件人本轮失败、按退避重试。 */
  readonly deliver: (options?: {
    readonly unreachable?: readonly string[];
    readonly nowMs?: number;
  }) => void;
  /** 某成员的连接全部断开 / 恢复（恢复时重新握手，同线上重连）。 */
  readonly setOnline: (userId: string, online: boolean) => void;
  /** 下 `count` 次该成员的发送在服务端写入前被拒。`code` 给定时模拟服务端策略拒收（BLOCKED 等），否则按断线。 */
  readonly failSends: (userId: string, count: number, code?: DmRpcError) => void;
  readonly messages: () => ChannelMessageView[];
}

interface Live {
  readonly userId: string;
  readonly sink: ChannelSyncSink;
  close: () => void;
}

const NOW = Date.parse("2026-11-08T00:00:00.000Z");

export function createFakeDirectConversation(options: {
  readonly a: string;
  readonly b: string;
  readonly conversationId?: string;
  /** a 发起时的判定：request = b 没关注 a，会话对 b 是消息请求（SIGLA-2137）。默认 direct。 */
  readonly mode?: "direct" | "request";
}): FakeDirectConversation {
  const conversationId = options.conversationId ?? "dm_fake";
  let clock = NOW;
  const now = () => {
    clock += 1;
    return clock;
  };
  const channel = createNodeSqliteStorage();
  migrateChannelSchema(channel, CHANNEL_SCHEMA_MIGRATIONS, () => new Date(NOW));
  openDirectConversationMember(channel, {
    pair: directPairOf(options.a, options.b),
    initiatorId: options.a,
    decision: options.mode ?? "direct",
    hardDenied: false,
    readReceipts: { initiator: true, recipient: true },
    now: new Date(NOW).toISOString(),
  });
  const inboxes = new Map<string, ChannelStorage>();
  for (const userId of [options.a, options.b]) {
    const inbox = createNodeSqliteStorage();
    migrateChannelSchema(inbox, INBOX_SCHEMA_MIGRATIONS, () => new Date(NOW));
    inboxes.set(userId, inbox);
  }
  const online = new Map<string, boolean>();
  const pendingFailures = new Map<string, { count: number; code: DmRpcError | null }>();
  const channelConnections = new Set<Live>();
  // 临时帧（SIGLA-2136）：已读回执按真 schema 算，正在输入只在内存（同线上 TTL 语义）。
  const presenceListeners = new Map<string, Set<DmPresenceListener>>();
  const typingUntilOf = new Map<string, number>();
  const inboxConnections = new Set<{
    readonly userId: string;
    readonly since: () => number | null;
    readonly sink: InboxSyncSink;
    open: boolean;
  }>();
  const listenersOf = (userId: string) => {
    const existing = presenceListeners.get(userId);
    if (existing !== undefined) return existing;
    const created = new Set<DmPresenceListener>();
    presenceListeners.set(userId, created);
    return created;
  };
  const readFrameFor = (userId: string): DmReadFrame | null => {
    const state = peerReadStateOf(channel, userId);
    return state === null
      ? null
      : {
          type: DM_READ_FRAME,
          userId: state.peerId,
          seq: state.seq,
          at: state.at,
          visible: state.visible,
        };
  };
  const broadcastRead = () => {
    for (const userId of [options.a, options.b]) {
      const frame = readFrameFor(userId);
      if (frame === null) continue;
      for (const listener of listenersOf(userId)) listener.onRead(frame);
    }
  };
  const membersFrameFor = (userId: string): DmMembersFrame | null => {
    const view = directMembersViewOf(channel, userId);
    return view === null ? null : { type: DM_MEMBERS_FRAME, ...view };
  };
  const broadcastMembers = () => {
    for (const userId of [options.a, options.b]) {
      const frame = membersFrameFor(userId);
      if (frame === null) continue;
      for (const listener of listenersOf(userId)) listener.onMembers(frame);
    }
  };
  const broadcastTyping = (senderId: string, typing: boolean, until: number | null) => {
    for (const userId of [options.a, options.b]) {
      if (userId === senderId) continue;
      const frame: DmTypingFrame = {
        type: DM_TYPING_FRAME,
        userId: senderId,
        typing,
        expiresAt: until === null ? null : new Date(until).toISOString(),
      };
      for (const listener of listenersOf(userId)) listener.onTyping(frame);
    }
  };
  const isOnline = (userId: string) => online.get(userId) ?? true;

  const asFailure = (error: unknown): Error =>
    error instanceof DmError
      ? new DmRpcFailure(error.code)
      : error instanceof Error
        ? error
        : new Error(String(error));

  const broadcast = (message: ChannelMessageView) => {
    const version = readChannelHead(channel).version;
    for (const live of channelConnections)
      live.sink.onFrame({ type: CHANNEL_DELTA_FRAME, messages: [message], version });
  };

  const handshakeChannel = (live: Live, since: Parameters<typeof planChannelSync>[1]) => {
    const member = directMemberOf(channel, live.userId);
    live.sink.onConnected(true);
    live.sink.onFrame(
      planChannelSync(channel, since, member?.lastReadSeq ?? 0, member?.clearedThroughSeq ?? 0),
    );
  };

  const handshakeInbox = (connection: {
    readonly userId: string;
    readonly since: () => number | null;
    readonly sink: InboxSyncSink;
    open: boolean;
  }) => {
    const inbox = inboxes.get(connection.userId);
    if (!inbox) throw new Error("not a member");
    connection.open = true;
    connection.sink.onConnected(true);
    connection.sink.onFrame(planInboxSync(inbox, connection.since()));
  };

  const conversationsFor = (userId: string): DmConversationTransport => ({
    open: (id, since, sink) => {
      if (id !== conversationId) throw new Error(`unknown conversation ${id}`);
      const live: Live = { userId, sink, close: () => undefined };
      channelConnections.add(live);
      if (isOnline(userId)) handshakeChannel(live, since);
      live.close = () => {
        channelConnections.delete(live);
        sink.onConnected(false);
      };
      return () => live.close();
    },
    send: (id, params) => {
      if (id !== conversationId || !isOnline(userId)) return Promise.reject(new DmOfflineError());
      const failure = pendingFailures.get(userId);
      if (failure !== undefined && failure.count > 0) {
        pendingFailures.set(userId, { ...failure, count: failure.count - 1 });
        return Promise.reject(
          failure.code === null ? new DmOfflineError() : new DmRpcFailure(failure.code),
        );
      }
      try {
        const ms = now();
        const sent = sendDirectMessage(channel, {
          senderId: userId,
          messageId: params.messageId,
          body: params.body,
          replyToSeq: params.replyToSeq ?? null,
          ...(params.card === undefined ? {} : { card: params.card }),
          ...(params.entities === undefined ? {} : { entities: params.entities }),
          now: new Date(ms).toISOString(),
          nowMs: ms,
        });
        if (!sent.duplicate) broadcast(sent.message);
        if (sent.accepted) broadcastMembers();
        if (!sent.duplicate) broadcastRead();
        if (typingUntilOf.delete(userId)) broadcastTyping(userId, false, null);
        return Promise.resolve(sent.message);
      } catch (error) {
        return Promise.reject(
          error instanceof DmError
            ? new DmRpcFailure(error.code)
            : error instanceof Error
              ? error
              : new Error(String(error)),
        );
      }
    },
    edit: (id, params) => {
      if (id !== conversationId || !isOnline(userId)) return Promise.reject(new DmOfflineError());
      try {
        const ms = now();
        const message = editDirectMessage(channel, {
          userId,
          seq: params.seq,
          body: params.body,
          ...(params.entities === undefined ? {} : { entities: params.entities }),
          now: new Date(ms).toISOString(),
          nowMs: ms,
        });
        broadcast(message);
        return Promise.resolve(message);
      } catch (error) {
        return Promise.reject(asFailure(error));
      }
    },
    unsend: (id, params) => {
      if (id !== conversationId || !isOnline(userId)) return Promise.reject(new DmOfflineError());
      try {
        const ms = now();
        const message = unsendDirectMessage(channel, {
          userId,
          seq: params.seq,
          now: new Date(ms).toISOString(),
          nowMs: ms,
        });
        broadcast(message);
        return Promise.resolve(message);
      } catch (error) {
        return Promise.reject(asFailure(error));
      }
    },
    react: (id, params) => {
      if (id !== conversationId || !isOnline(userId)) return Promise.reject(new DmOfflineError());
      try {
        const ms = now();
        const message = reactToDirectMessage(channel, {
          userId,
          seq: params.seq,
          emoji: params.emoji,
          active: params.active,
          now: new Date(ms).toISOString(),
        });
        broadcast(message);
        return Promise.resolve(message);
      } catch (error) {
        return Promise.reject(asFailure(error));
      }
    },
    loadOlder: (id, beforeSeq, limit) =>
      Promise.resolve(
        id === conversationId
          ? loadOlderChannelMessages(
              channel,
              beforeSeq,
              limit,
              directMemberOf(channel, userId)?.clearedThroughSeq ?? 0,
            )
          : null,
      ),
    markRead: (id, seq) => {
      if (id !== conversationId || !isOnline(userId)) return Promise.reject(new DmOfflineError());
      const ms = now();
      const advanced = markDirectRead(channel, {
        userId,
        seq,
        now: new Date(ms).toISOString(),
        nowMs: ms,
      });
      if (advanced) broadcastRead();
      return Promise.resolve();
    },
    observe: (id, listener) => {
      if (id !== conversationId) throw new Error(`unknown conversation ${id}`);
      const listeners = listenersOf(userId);
      listeners.add(listener);
      const members = membersFrameFor(userId);
      if (members !== null) listener.onMembers(members);
      const read = readFrameFor(userId);
      if (read !== null) listener.onRead(read);
      const until = typingUntilOf.get(options.a === userId ? options.b : options.a) ?? null;
      if (until !== null && until > Date.now())
        listener.onTyping({
          type: DM_TYPING_FRAME,
          userId: options.a === userId ? options.b : options.a,
          typing: true,
          expiresAt: new Date(until).toISOString(),
        });
      return () => listeners.delete(listener);
    },
    setTyping: (id, typing) => {
      if (id !== conversationId || !isOnline(userId)) return Promise.reject(new DmOfflineError());
      const until = typing ? Date.now() + DM_TYPING_TTL_MS : null;
      if (until === null) typingUntilOf.delete(userId);
      else typingUntilOf.set(userId, until);
      broadcastTyping(userId, typing, until);
      return Promise.resolve();
    },
    respondToRequest: (id, action) => {
      if (id !== conversationId || !isOnline(userId)) return Promise.reject(new DmOfflineError());
      const ms = now();
      const input = { userId, now: new Date(ms).toISOString(), nowMs: ms };
      try {
        if (action === "accept") {
          acceptDirectRequest(channel, input);
          broadcastMembers();
          broadcastRead();
        } else deleteDirectRequest(channel, input);
        return Promise.resolve();
      } catch (error) {
        return Promise.reject(
          error instanceof DmError
            ? new DmRpcFailure(error.code)
            : error instanceof Error
              ? error
              : new Error(String(error)),
        );
      }
    },
  });

  const broadcastInboxEntry = (userId: string, entry: Parameters<InboxSyncSink["onFrame"]>[0]) => {
    for (const connection of inboxConnections)
      if (connection.userId === userId && connection.open) connection.sink.onFrame(entry);
  };

  const inboxFor = (userId: string): InboxTransport => ({
    open: (since, sink): InboxConnection => {
      const connection = { userId, since, sink, open: false };
      inboxConnections.add(connection);
      if (isOnline(userId)) handshakeInbox(connection);
      const request = (method: InboxRpcMethod, params: unknown): Promise<unknown> => {
        const inbox = inboxes.get(userId);
        if (!isOnline(userId) || !inbox) return Promise.reject(new DmOfflineError());
        const conversation = (params ?? {}) as {
          conversationId?: unknown;
          pinned?: unknown;
          duration?: unknown;
        };
        const conversationId =
          typeof conversation.conversationId === "string" ? conversation.conversationId : "";
        try {
          if (method === "pin" || method === "unpin") {
            const entry = setInboxPinned(inbox, {
              conversationId,
              pinned: method === "pin",
              now: new Date(now()).toISOString(),
              nowMs: now(),
            });
            broadcastInboxEntry(userId, {
              type: INBOX_DELTA_FRAME,
              rev: entry.rev,
              entries: [entry],
            });
            return Promise.resolve({ entry });
          }
          if (method === "mute") {
            const duration = conversation.duration;
            if (
              duration !== null &&
              duration !== "1h" &&
              duration !== "8h" &&
              duration !== "forever"
            )
              throw new InboxActionError("BAD_REQUEST");
            const ms = now();
            const entry = setInboxMuted(inbox, {
              conversationId,
              duration: duration,
              nowMs: ms,
            });
            broadcastInboxEntry(userId, {
              type: INBOX_DELTA_FRAME,
              rev: entry.rev,
              entries: [entry],
            });
            return Promise.resolve({ entry });
          }
          if (conversationId === "") throw new InboxActionError("BAD_REQUEST");
          const cleared = clearDirectHistory(channel, { userId, nowMs: now() });
          return Promise.resolve({ cleared });
        } catch (error) {
          if (error instanceof InboxActionError)
            return Promise.reject(new InboxRpcFailure(error.code));
          return Promise.reject(error instanceof Error ? error : new Error(String(error)));
        }
      };
      return {
        close: () => {
          inboxConnections.delete(connection);
          if (connection.open) sink.onConnected(false);
        },
        // 假 DO 按方法回与真收件箱 DO 同形的结果（契约 `inboxRpcResults`）；形状由客户端测试与契约测试守。
        request: request as InboxConnection["request"],
      };
    },
  });

  return {
    conversationId,
    clientFor: (userId) => ({
      http: {
        availability: () => Promise.resolve("direct"),
        open: (peerId) =>
          Promise.resolve({
            conversationId,
            peerId,
            mode: directMembersViewOf(channel, userId)?.peer === "request" ? "request" : "direct",
            readOnly: false,
          }),
        settings: () =>
          Promise.resolve({
            dmPolicy: "everyone",
            readReceipts: true,
            dmPushPreview: true,
            groupInvitePolicy: "everyone",
          }),
        updateSettings: (update) =>
          Promise.resolve({
            dmPolicy: update.dmPolicy ?? "everyone",
            readReceipts: update.readReceipts ?? true,
            dmPushPreview: update.dmPushPreview ?? true,
            groupInvitePolicy: update.groupInvitePolicy ?? "everyone",
          }),
        terms: () => Promise.resolve({ accepted: true, acceptedAt: null }),
        acceptTerms: () => Promise.resolve({ accepted: true, acceptedAt: null }),
        reportMessage: () =>
          Promise.resolve({ reportId: "01KS1G1AREPORT000000000000", status: "open" }),
        reportUser: () =>
          Promise.resolve({ reportId: "01KS1G1AREPORT000000000000", status: "open" }),
        blockedIds: () => Promise.resolve([]),
      },
      conversations: conversationsFor(userId),
      inbox: inboxFor(userId),
      media: {
        upload: (_channelId, input) => {
          const at = now();
          const upload = createDmMediaUpload(channel, {
            conversationId,
            userId,
            mime: input.mime,
            size: input.blob.size,
            width: input.width,
            height: input.height,
            now: new Date(at).toISOString(),
            nowMs: at,
          });
          completeDmMediaUpload(channel, {
            userId,
            token: upload.token,
            size: input.blob.size,
            now: new Date(at).toISOString(),
            nowMs: at,
          });
          return Promise.resolve({ token: upload.token });
        },
        source: () =>
          Promise.resolve({
            uri: "data:image/png;base64,iVBORw0KGgo=",
            headers: {},
          }),
      },
    }),
    deliver: ({ unreachable = [], nowMs } = {}) => {
      const at = nowMs ?? now();
      for (const delivery of dueDmFanouts(channel, conversationId, at)) {
        if (unreachable.includes(delivery.recipientId)) {
          failDmFanout(channel, delivery.recipientId, at);
          continue;
        }
        const inbox = inboxes.get(delivery.recipientId);
        if (!inbox) continue;
        const applied = applyInboxUpdate(inbox, delivery.update, at);
        ackDmFanout(channel, delivery.recipientId);
        if (applied === null) continue;
        for (const entry of [applied.entry, ...applied.folded])
          for (const connection of inboxConnections)
            if (connection.userId === delivery.recipientId && connection.open)
              connection.sink.onFrame({
                type: INBOX_DELTA_FRAME,
                rev: entry.rev,
                entries: [entry],
              });
      }
    },
    setOnline: (userId, value) => {
      online.set(userId, value);
      for (const live of channelConnections) {
        if (live.userId !== userId) continue;
        if (value) handshakeChannel(live, null);
        else live.sink.onConnected(false);
      }
      for (const connection of inboxConnections) {
        if (connection.userId !== userId) continue;
        if (value) handshakeInbox(connection);
        else if (connection.open) {
          connection.open = false;
          connection.sink.onConnected(false);
        }
      }
    },
    failSends: (userId, count, code) => pendingFailures.set(userId, { count, code: code ?? null }),
    messages: () => planChannelSync(channel, null, 0).messages.slice(),
  };
}
