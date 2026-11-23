// 线程连接器组件（ADR-0229 §1，SIGLA-1897；FINDINGS Q1 / Q4）：不渲染任何东西，收纳 `useAgent` / `useAgentChat`，把帧经
// `BotThreadConnector` 写进 `@sigla/conversation-store` 的会话 store（SIGLA-1929）。壳把它放在 `<Suspense fallback={null}>`
// 里——换票挂起时线程画面照常（副本 / 内存 store / 骨架）。
//
// - 协议：升级 URL 带 `since=<lastId>:<version>`；
//   `since` 在 `fetchTicket` 里现读 store（每次重连都现读），不进 `queryDeps`。
// - `useAgentChat` 降为在途层：只持有正在发送 / 正在流式的消息，不注入副本（否则每次发消息都上传整条线程）；每轮结束、
//   `busy` 回落后清空（此时 done 之前的增量帧已进 store）。
//
// 鉴权两段（同 SIGLA-1656）：连接 `?bot=&ticket=`，ticket 每次（重）连前用 Bearer 现换（一次性、60s，长 token 永不进 URL）；
// 每轮 chat 帧 body 带 `sessionToken`。失去屏需求即断开（ADR-0130），重获时换代（新票）。
import { useEffect, useEffectEvent, useRef } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useAgentChat } from "agents/chat/react";
import { useAgent } from "agents/react";
import { useStore } from "zustand";

import { CHAT_SKILL_MENTIONS_FIELD, type ThreadSideFrame } from "@sigla/agent-tooling";
import {
  conversationCursorOf,
  conversationHydrated,
  dropOutgoing,
  flushNextOutgoing,
  markOutgoingConfirmed,
  markOutgoingFailed,
  outgoingOf,
  retryFailedOutgoing,
  startConversationSync,
  type OutgoingEntry,
} from "@sigla/conversation-store";
import { useCurrentNetwork } from "@sigla/runtime-registry";
import type { MarketDataDemand, Network } from "@sigla/shared-kernel";

import { BOT_SOCKET_PATH } from "../../contract/sockets";
import {
  botConnectionCloseOf,
  chatRejectReasonOf,
  withoutRejectedTail,
} from "../../domain/calculators/threadModel";
import { CHAT_ATTACHMENTS_FIELD } from "../../domain/value-objects/chatAttachment";
import { CHAT_SESSION_TOKEN_FIELD } from "../../domain/value-objects/chatProtocol";
import { CHAT_REPLY_TO_FIELD } from "../../domain/value-objects/threadAnnotations";
import {
  EDIT_ERRORS,
  EDIT_METHOD,
  REACT_ERRORS,
  REACT_METHOD,
  REMOVE_ERRORS,
  REMOVE_METHOD,
} from "../../domain/value-objects/threadSyncProtocol";
import { BotApiError } from "../../infrastructure/client/botApi";
import type { BotOwnerSession, BotRuntime } from "../../infrastructure/client/botRuntime";
import { readOwnerAccessToken } from "../../infrastructure/client/ownerSession";
import type { BotConnectionGeneration } from "../hooks/useBotChat";
import { botsKey, withBotApi } from "../hooks/useBots";
import { useBotRuntime } from "../providers/botRuntimeSlot";
import { createBotThreadConnector, threadHandshakeQuery } from "./BotThreadConnector";
import {
  attachThreadController,
  botOutgoingPayloadOf,
  enqueueBotOutgoing,
  forgetBotThread,
  publishThreadLive,
  takePrefetchedTicket,
  threadOwnerOf,
  type ThreadStore,
} from "./threadStore";
import { useThreadStore } from "./useThreadStore";

type AgentChat = ReturnType<typeof useAgentChat>;

/**
 * 队列的一条交给 WS：id 固定，重发同一个 id 由服务端按 id 幂等，不会产生重复消息。
 * 首次发送用整条消息（AI SDK 只在「替换已有消息」时才认 `messageId`）；重试时这条乐观消息可能还在
 * `chat.messages` 里，用 `messageId` 原位替换，避免同 id 重复入列。
 */
async function sendQueuedMessage(
  store: ThreadStore,
  chat: AgentChat,
  entry: OutgoingEntry,
): Promise<void> {
  const payload = botOutgoingPayloadOf(entry);
  if (payload === null) {
    dropOutgoing(store, entry.messageId);
    return;
  }
  const mentions = payload.skillMentions ?? [];
  const replyTo = payload.replyTo;
  // 附件 / 回复目标走帧 body（同会话 token 的通道），服务端校验后重建进消息 metadata；本地乐观消息不预填 metadata
  const existing = chat.messages.some((message) => message.id === entry.messageId);
  const body = {
    ...(payload.attachments.length === 0 ? {} : { [CHAT_ATTACHMENTS_FIELD]: payload.attachments }),
    ...(mentions.length === 0
      ? {}
      : { [CHAT_SKILL_MENTIONS_FIELD]: mentions.map((ref) => ref.skillId) }),
    ...(replyTo === undefined ? {} : { [CHAT_REPLY_TO_FIELD]: replyTo.id }),
  };
  await chat.sendMessage(
    existing
      ? { text: payload.text, messageId: entry.messageId }
      : {
          id: entry.messageId,
          role: "user",
          parts: [{ type: "text", text: payload.text }],
        },
    Object.keys(body).length === 0 ? undefined : { body },
  );
}

/** 异步 query 的缓存只用来跨渲染复用同一张票；换票只靠「重连删缓存」与换代，不靠到期（到期会触发无谓重连）。 */
const TICKET_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/** bot origin → partysocket 的 host + 协议（http → ws，https → wss；不靠 partysocket 按网段猜）。 */
export function socketAddressOf(origin: string): { host: string; protocol: "ws" | "wss" } {
  const url = new URL(origin);
  return { host: url.host, protocol: url.protocol === "https:" ? "wss" : "ws" };
}

/** 现换一张 WS 票。不抛：异步 query 抛错会穿过 Suspense 落到错误边界；空票让握手被拒，走退避重连再换。 */
export async function exchangeWsTicket(
  runtime: BotRuntime,
  network: Network,
  queryClient: QueryClient,
  session: BotOwnerSession,
  botId: string,
): Promise<string> {
  try {
    return await withBotApi(runtime, queryClient, session, (api) => api.wsTicket(botId));
  } catch (error) {
    // 非 API 失败（Keychain 读失败等）是意外：记下来再降级，别静默吞
    if (!(error instanceof BotApiError)) console.error("[Bot chat] WS ticket failed", error);
    // bot 已删：清掉它的线程，刷新列表，选中回落到别的 bot（本连接随之卸载）
    else if (error.failure === "bot_not_found") {
      await forgetBotThread(threadOwnerOf(runtime, session), botId);
      await queryClient.invalidateQueries({ queryKey: botsKey(runtime, network, session) });
    }
    return "";
  }
}

export interface ThreadSyncProps {
  readonly session: BotOwnerSession;
  readonly botId: string;
  readonly demand: MarketDataDemand;
  /** 来自 Suspense 边界外的 `useConnectionGeneration()`。 */
  readonly connection: BotConnectionGeneration;
  /** 一轮结束（含其他设备 / routine 发起的、重连回放的）：刷新画像 / Routine 等派生。 */
  readonly onTurnSettled: () => void;
  /** 线程连接上的旁路帧处理器（各能力发布，壳拼好交进来）；缺省没有。 */
  readonly sideFrames?: readonly ThreadSideFrame[];
}

export function ThreadSyncProvider({
  session,
  botId,
  demand,
  connection,
  onTurnSettled,
  sideFrames,
}: ThreadSyncProps): null {
  const runtime = useBotRuntime();
  const network = useCurrentNetwork();
  const origin = runtime.botOrigin();
  const queryClient = useQueryClient();
  const store = useThreadStore(session, botId);
  const owner = threadOwnerOf(runtime, session);
  const { mountId, generation, armed, renew } = connection;
  const connected = useStore(store, (state) => state.connected);

  const fetchTicket = async (): Promise<Record<string, string>> => {
    const [prefetched] = await Promise.all([
      takePrefetchedTicket(owner, botId),
      // 冷启动：副本读完再定游标，否则 since 带不上、白白拿一次 reset
      conversationHydrated(store),
    ]);
    const ticket =
      prefetched ?? (await exchangeWsTicket(runtime, network, queryClient, session, botId));
    return {
      bot: botId,
      ticket,
      ...threadHandshakeQuery(conversationCursorOf(store.getState().conversation)),
    };
  };

  const agent = useAgent({
    agent: "bot",
    name: botId,
    ...socketAddressOf(origin),
    // partysocket 的 basePath 不带前导斜杠：`v1/ws`（ADR-0319 §3）
    basePath: BOT_SOCKET_PATH.slice(1),
    query: fetchTicket,
    queryDeps: [origin, botId, mountId, generation, session.revision],
    cacheTtl: TICKET_CACHE_TTL_MS,
    // ADR-0130：屏需求在、且本代连接已就绪才连
    enabled: demand.data && armed,
    onConnectionError: (error) => {
      const close = botConnectionCloseOf(error.code);
      // 会话被拒：runtime 那层顺带清副本（`withThreadCleanup`）
      if (close === "session_invalid") void runtime.settleRejectedSession(session);
      // 连接期间平台暂停（SIGLA-1664）：重拉 `/me`，Bot tab 换成维护中
      else if (close === "access_revoked")
        void queryClient.invalidateQueries({ queryKey: ["bot-access"] });
      else if (close === "bot_deleted") {
        void forgetBotThread(owner, botId);
        void queryClient.invalidateQueries({ queryKey: botsKey(runtime, network, session) });
      }
    },
  });

  const chat = useAgentChat({
    agent,
    // 线程走 `sigla_thread_*` 帧进外置 store；HTTP `/get-messages` 不带鉴权，不用
    getInitialMessages: null,
    // 一 bot 恒一条线程、服务端是权威：在途层的本地改动不回写服务端
    syncMessagesToServer: false,
    body: async () => ({
      [CHAT_SESSION_TOKEN_FIELD]: (await readOwnerAccessToken(runtime, session)) ?? "",
    }),
    onTurnEnd: (event) => {
      onTurnSettled();
      // 一轮跑完凭证状态可能翻了，`/me` 带的 keyFailures 决定首屏失效卡（SIGLA-1666）。只看现场的轮次。
      if (!event.replay) void queryClient.invalidateQueries({ queryKey: ["bot-access"] });
    },
  });

  // 服务端帧 + 连接开合：`useAgentChat` 忽略 `sigla_thread_*`，连接器自己收（外部订阅），经 store 契约回流；
  // 各能力的推送（云电脑实时输出 / 状态行、桌面动作确认、连接草稿结论）走旁路帧处理器，不进线程消息。
  // 处理器每帧现读最新一份：壳给的数组不进依赖，免得每次渲染重建连接
  const currentSideFrames = useEffectEvent(() => sideFrames ?? []);
  useEffect(
    () =>
      startConversationSync(
        store,
        createBotThreadConnector(agent, { sideFrames: currentSideFrames, thread: store }),
      ),
    [agent, store],
  );

  const rejectReason = chatRejectReasonOf(chat.error);
  const busy = chat.status === "submitted" || chat.isStreaming || chat.isRecovering;
  const connectionClose =
    chat.connectionError === null ? null : botConnectionCloseOf(chat.connectionError.code);
  // 被拒的那条服务端没落线程：在途层里去掉乐观插入的尾巴
  const inflight = rejectReason === null ? chat.messages : withoutRejectedTail(chat.messages);
  const recovering = chat.isRecovering;
  const failed = chat.status === "error" && rejectReason === null;
  const disconnected = connectionClose === "other";
  useEffect(() => {
    publishThreadLive(store, { inflight, busy, recovering, rejectReason, failed, disconnected });
  }, [store, inflight, busy, recovering, rejectReason, failed, disconnected]);

  useEffect(
    () =>
      attachThreadController(store, {
        send: (text, attachments, skillMentions, replyTo) => {
          enqueueBotOutgoing(store, {
            messageId: runtime.randomId(),
            text,
            attachments,
            ...(skillMentions === undefined ? {} : { skillMentions }),
            ...(replyTo === undefined ? {} : { replyTo }),
            queuedAt: Date.now(),
          });
          void flushNextOutgoing(store, (entry) => sendQueuedMessage(store, chat, entry));
        },
        react: async (messageId, emoji) => {
          try {
            await agent.call(REACT_METHOD, [messageId, emoji]);
            return null;
          } catch (error) {
            const code = error instanceof Error ? error.message : "";
            return (REACT_ERRORS as readonly string[]).includes(code) ? code : "internal";
          }
        },
        edit: async (messageId, text) => {
          try {
            await agent.call(EDIT_METHOD, [messageId, text]);
            return null;
          } catch (error) {
            const code = error instanceof Error ? error.message : "";
            return (EDIT_ERRORS as readonly string[]).includes(code) ? code : "internal";
          }
        },
        remove: async (messageId) => {
          try {
            await agent.call(REMOVE_METHOD, [messageId]);
            return null;
          } catch (error) {
            const code = error instanceof Error ? error.message : "";
            return (REMOVE_ERRORS as readonly string[]).includes(code) ? code : "internal";
          }
        },
        stop: () => void chat.stop(),
        reconnect: renew,
      }),
    [store, chat, renew, runtime, agent],
  );

  // 连接恢复 / 上一轮结束：把队首一条发出去（一次一条，顺序不乱）。断线期间 pending 留在队列（副本里）。
  const wasConnected = useRef(false);
  useEffect(() => {
    if (!connected) {
      wasConnected.current = false;
      return;
    }
    if (!wasConnected.current) {
      wasConnected.current = true;
      // 网络失败不该要用户手点重试：连接恢复时 failed 重新排队（同一个 messageId，服务端幂等）
      retryFailedOutgoing(store);
    }
    if (busy) return;
    void flushNextOutgoing(store, (entry) => sendQueuedMessage(store, chat, entry));
  }, [connected, busy, store, chat]);

  // 回复流已经开始（收到服务端第一个 chunk）= 请求已被服务端接受：立刻确认，之后流式中断只算「回复没跑完」，
  // 不把用户消息留在 pending / failed 里重发。线程回显仍会按同 id 清掉条目。
  useEffect(() => {
    if (!chat.isStreaming) return;
    const inflightIds = new Set(chat.messages.map((message) => message.id));
    for (const entry of outgoingOf(store)) {
      if (entry.status === "pending" && inflightIds.has(entry.messageId))
        markOutgoingConfirmed(store, entry.messageId);
    }
  }, [chat.isStreaming, chat.messages, store]);

  // 请求没起来就进了错误态（socket 写失败 / 连接断开）：队列里仍是 pending 的这条就是发送失败，
  // 标 failed 等连接恢复后按同一个 messageId 重发；已经在服务端落库的条目已被回显 / 上一条 effect 确认，不受影响。
  useEffect(() => {
    if (busy || chat.status !== "error") return;
    for (const entry of outgoingOf(store)) {
      if (entry.status === "pending")
        markOutgoingFailed(store, entry.messageId, chat.error?.message ?? "send failed");
    }
  }, [busy, chat.error, chat.status, store]);

  // 每轮结束（busy 回落）清空在途层：本轮消息已经随 done 之前的增量帧进了 store（FINDINGS S2）
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy) chat.setMessages([]);
    wasBusy.current = busy;
  }, [busy, chat]);

  return null;
}
