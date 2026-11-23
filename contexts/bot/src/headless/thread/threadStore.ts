// Bot 线程在 `@sigla/conversation-store` 之上的专属层（ADR-0229 §1 → ADR-0237，SIGLA-1929）。通用部分（注册表 / 副本 /
// 同步态机 / 分页 / 清除）住包里；这里只剩 Bot 自己的：
// - 所有者键与会话键（`bot` × botId）；
// - 在途层（`useAgentChat` 的派生）与发送 / 停止 / 换代动作——聊天专属，社交没有；
// - 意图预取票（ADR-0229 §1）；
// - 清除时机的 Bot 入口（bot 被删、会话被拒）。
import type { UIMessage } from "ai";
import { createStore, type StoreApi } from "zustand/vanilla";

import { MESSAGE_SKILL_REFS_METADATA_KEY, type SkillRef } from "@sigla/agent-tooling";
import {
  bindConversationReplica,
  conversationStoreFor,
  enqueueOutgoing,
  forgetAllConversations,
  forgetConversation,
  observeConversationOwner,
  outgoingOf,
  resetConversationStoresForTest,
  type ConversationKey,
  type ConversationStore,
  type OutgoingEntry,
} from "@sigla/conversation-store";

import type { ChatAttachment } from "../../domain/value-objects/chatAttachment";
import type { ChatRejectReason } from "../../domain/value-objects/chatProtocol";
import {
  MESSAGE_REPLY_METADATA_KEY,
  type ReplyAuthorKind,
} from "../../domain/value-objects/threadAnnotations";
import type {
  BotOwnerSession,
  BotRuntime,
  ReplicaContentFilter,
  ThreadReplicaPort,
} from "../../infrastructure/client/botRuntime";

/** Bot 线程的会话 store：消息是 `UIMessage`，[[未读分界]]是 `last_read_at`（ISO）。 */
export type ThreadStore = ConversationStore<UIMessage, string | null>;

/** 回复某条消息时随发送走的快照（SIG-250）：界面上先画引用条，服务端校正为权威一份。 */
export interface BotReplyDraft {
  readonly id: string;
  readonly author: ReplyAuthorKind;
  readonly excerpt: string;
}

/**
 * 待发送队列里的载荷（ADR-0252 第 17 条）：重发所需的文本 / 附件 / 回复目标 + 冷启动时给 UI 的乐观消息。
 * 队列只存可序列化数据；怎么发由 `<ThreadSync>` 注入。
 */
export interface BotOutgoingPayload {
  readonly text: string;
  readonly attachments: readonly ChatAttachment[];
  /** 点名的 skill（`/`，SIGLA-2483）：帧里只发 id，服务端钉当前版本；缺省 = 没点名（旧队列条目）。 */
  readonly skillMentions?: readonly SkillRef[];
  /** 回复目标（SIG-250）：帧里只发 id，服务端拍快照；缺省 = 不是回复。 */
  readonly replyTo?: BotReplyDraft;
  /** 乐观消息（id = messageId），断线 / 杀进程后从副本恢复时线程里照常显示。 */
  readonly message: UIMessage;
}

/** 入队一条用户消息（幂等键 = messageId）；同一个 id 重复入队无操作。 */
export function enqueueBotOutgoing(
  store: ThreadStore,
  input: {
    readonly messageId: string;
    readonly text: string;
    readonly attachments: readonly ChatAttachment[];
    readonly skillMentions?: readonly SkillRef[];
    readonly replyTo?: BotReplyDraft;
    readonly queuedAt: number;
  },
): void {
  const metadata = {
    // 乐观消息先用选择时看到的版本画 chip；服务端钉的版本随线程同步回来替换
    ...(input.skillMentions === undefined || input.skillMentions.length === 0
      ? {}
      : { [MESSAGE_SKILL_REFS_METADATA_KEY]: input.skillMentions }),
    // 乐观引用条先用本地快照；服务端记下权威一份后随线程同步回来替换
    ...(input.replyTo === undefined ? {} : { [MESSAGE_REPLY_METADATA_KEY]: input.replyTo }),
  };
  const payload: BotOutgoingPayload = {
    text: input.text,
    attachments: input.attachments,
    ...(input.skillMentions === undefined || input.skillMentions.length === 0
      ? {}
      : { skillMentions: input.skillMentions }),
    ...(input.replyTo === undefined ? {} : { replyTo: input.replyTo }),
    message: {
      id: input.messageId,
      role: "user",
      parts: [{ type: "text", text: input.text }],
      ...(Object.keys(metadata).length === 0 ? {} : { metadata }),
    },
  };
  enqueueOutgoing(store, {
    messageId: input.messageId,
    queuedAt: input.queuedAt,
    payload,
  });
}

/** 队列里的乐观消息（入队顺序）：与 store / 在途层按 id 合并后交给线程视图。 */
export function botOutgoingMessagesOf(store: ThreadStore): readonly UIMessage[] {
  return outgoingOf(store)
    .map((entry) => botOutgoingPayloadOf(entry)?.message)
    .filter((message): message is UIMessage => message !== undefined);
}

/** 取一条队列条目的载荷；形状不对（旧版本 / 损坏）→ null，调用方丢弃这一条。 */
export function botOutgoingPayloadOf(entry: OutgoingEntry): BotOutgoingPayload | null {
  const payload: unknown = entry.payload;
  if (typeof payload !== "object" || payload === null) return null;
  const { text, attachments, message } = payload as Partial<BotOutgoingPayload>;
  if (typeof text !== "string" || !Array.isArray(attachments)) return null;
  if (typeof message !== "object" || message === null || message.id !== entry.messageId)
    return null;
  return payload as BotOutgoingPayload;
}

export const botConversationKey = (botId: string): ConversationKey => ({
  source: "bot",
  id: botId,
});

/** 线程所有者键：bot origin（随网络）× 用户。换网络 / 换账户互不可见；同账户重新登录沿用（revision 不进键）。 */
export function threadOwnerOf(runtime: BotRuntime, session: BotOwnerSession): string {
  return `${session.userId}@${runtime.botOrigin()}`;
}

/** 取（没有就建）某 bot 的线程 store。副本端口已由 `useBotRuntime` 绑定到 `bot` 来源。 */
export function threadStoreFor(owner: string, botId: string): ThreadStore {
  return conversationStoreFor<UIMessage, string | null>(owner, botConversationKey(botId));
}

// ── 在途层与动作（聊天专属）────────────────────────────────────────────────────────────────────────────

/** 连接器发布的在途层（`useAgentChat` 的派生）。 */
export interface ThreadLive {
  /** 正在发送的用户消息 + 正在流式的 assistant（FINDINGS Q4）；被拒的尾巴已去掉。 */
  readonly inflight: readonly UIMessage[];
  readonly busy: boolean;
  readonly recovering: boolean;
  readonly rejectReason: ChatRejectReason | null;
  readonly failed: boolean;
  /** 连接彻底断了、不会自动重连。 */
  readonly disconnected: boolean;
}

/** 连接器挂上后注册的聊天动作；挂起 / 卸载期间为 null（发送置灰）。 */
export interface ThreadController {
  readonly send: (
    text: string,
    attachments: readonly ChatAttachment[],
    skillMentions?: readonly SkillRef[],
    replyTo?: BotReplyDraft,
  ) => void;
  /** 加 / 取消一个表情（SIG-250）；成功 null，失败回服务端错误码。 */
  readonly react: (messageId: string, emoji: string) => Promise<string | null>;
  /** 编辑自己的一条消息（SIG-256）；成功 null，失败回服务端错误码。 */
  readonly edit: (messageId: string, text: string) => Promise<string | null>;
  /** 撤回自己的一条消息（SIG-256）；成功 null，失败回服务端错误码。 */
  readonly remove: (messageId: string) => Promise<string | null>;
  readonly stop: () => void;
  /** 换一代连接（新票、新游标）。 */
  readonly reconnect: () => void;
}

export interface ThreadLiveState {
  readonly live: ThreadLive;
  readonly controller: ThreadController | null;
}

export type ThreadLiveStore = StoreApi<ThreadLiveState>;

const IDLE: ThreadLive = {
  inflight: [],
  busy: false,
  recovering: false,
  rejectReason: null,
  failed: false,
  disconnected: false,
};

/** 随会话 store 同生共死：会话 store 被注册表清掉，这份也跟着不可达。 */
const liveStores = new WeakMap<ThreadStore, ThreadLiveStore>();

export function threadLiveStoreFor(store: ThreadStore): ThreadLiveStore {
  const existing = liveStores.get(store);
  if (existing !== undefined) return existing;
  const live = createStore<ThreadLiveState>(() => ({ live: IDLE, controller: null }));
  liveStores.set(store, live);
  return live;
}

/** 在途层：值没变不写（连接器每次渲染都会调）。 */
export function publishThreadLive(store: ThreadStore, patch: Partial<ThreadLive>): void {
  const liveStore = threadLiveStoreFor(store);
  const live = liveStore.getState().live;
  const changed = (Object.keys(patch) as (keyof ThreadLive)[]).some((key) =>
    key === "inflight"
      ? !sameMessages(live.inflight, patch.inflight ?? [])
      : live[key] !== patch[key],
  );
  if (changed) liveStore.setState({ live: { ...live, ...patch } });
}

function sameMessages(a: readonly UIMessage[], b: readonly UIMessage[]): boolean {
  return a.length === b.length && a.every((message, index) => message === b[index]);
}

/** 连接器挂上时注册聊天动作，返回注销（只注销自己注册的那份）。 */
export function attachThreadController(
  store: ThreadStore,
  controller: ThreadController,
): () => void {
  const liveStore = threadLiveStoreFor(store);
  liveStore.setState({ controller });
  return () => {
    if (liveStore.getState().controller !== controller) return;
    liveStore.setState({ controller: null });
  };
}

// ── 意图预取（ADR-0229 §1）──────────────────────────────────────────────────────────────────────────────

/** 票据 60 s 有效、一次性；留 15 s 余量给握手。 */
const PREFETCH_TTL_MS = 45_000;
const prefetched = new Map<
  string,
  { readonly at: number; readonly ticket: Promise<string | null> }
>();

const prefetchKey = (owner: string, botId: string) => `${owner}\n${botId}`;

/** 记下一张预换的票（`usePrefetchThread` 调）；同一 bot 在有效期内只换一次。 */
export function rememberPrefetchedTicket(
  owner: string,
  botId: string,
  exchange: () => Promise<string | null>,
): void {
  const key = prefetchKey(owner, botId);
  const current = prefetched.get(key);
  if (current !== undefined && Date.now() - current.at < PREFETCH_TTL_MS) return;
  prefetched.set(key, { at: Date.now(), ticket: exchange().catch(() => null) });
}

/** 取走预换的票（一次性）；过期 / 没有 → null，调用方现换。 */
export async function takePrefetchedTicket(owner: string, botId: string): Promise<string | null> {
  const key = prefetchKey(owner, botId);
  const entry = prefetched.get(key);
  prefetched.delete(key);
  if (entry === undefined || Date.now() - entry.at >= PREFETCH_TTL_MS) return null;
  const ticket = await entry.ticket;
  return ticket === "" ? null : ticket;
}

// ── 清除（ADR-0230 §4）──────────────────────────────────────────────────────────────────────────────────

/** bot 被删：丢它的内存 store、预取票与副本。 */
export async function forgetBotThread(owner: string, botId: string): Promise<void> {
  prefetched.delete(prefetchKey(owner, botId));
  await forgetConversation(owner, botConversationKey(botId));
}

/** 登出 / 会话被拒 / 切换账户：丢全部内存 store、预取票与本机全部副本。 */
export async function forgetAllThreads(): Promise<void> {
  prefetched.clear();
  await forgetAllConversations();
}

let observedOwner: string | null | undefined;

/**
 * 当前所有者（`useThreadStoreLifecycle` 调）：换了账户、或登出（null）→ 预取票先清（换票是按会话签的，旧票对新会话无效），
 * 再交给包按同一规则清 store 与副本（包自己判「进程内首次观察不清」）。
 */
export async function observeThreadOwner(owner: string | null): Promise<void> {
  if (observedOwner !== undefined && observedOwner !== owner) prefetched.clear();
  observedOwner = owner;
  await observeConversationOwner(owner);
}

/**
 * 会话被拒（401 / WS 4001）即清副本：包一层 runtime，让所有 `settleRejectedSession` 调用点（HTTP / WS / `/me`）都经过
 * 这里，不在各处各写一遍。`stale` = 被拒的是旧会话、期间已换新会话，不动。顺带把壳注入的副本端口绑到 `bot` 来源。
 */
let withCleanup = new WeakMap<BotRuntime, BotRuntime>();

/** 副本写入去不能留在设备上的内容（ADR-0299 §4，SIGLA-2398，过滤规则由壳注入）：读、删、清原样。 */
function contentFreeReplica(
  port: ThreadReplicaPort | null,
  filter: ReplicaContentFilter,
): ThreadReplicaPort | null {
  if (port === null) return null;
  return {
    ...port,
    write: (owner, conversation, replica) => {
      const messages = replica.messages.map(filter.strip);
      const stripped = messages.some((message, index) => message !== replica.messages[index]);
      // 去过内容：下次握手强制整帧，否则增量同步补不回这些 tool part
      return port.write(owner, conversation, {
        ...replica,
        messages,
        ...(stripped ? { version: filter.strippedVersion } : {}),
      });
    },
  };
}

export function withThreadCleanup(runtime: BotRuntime): BotRuntime {
  const cached = withCleanup.get(runtime);
  if (cached !== undefined) return cached;
  bindConversationReplica(
    "bot",
    contentFreeReplica(runtime.threadReplica, runtime.replicaContentFilter),
  );
  const wrapped: BotRuntime = {
    ...runtime,
    settleRejectedSession: async (session) => {
      const outcome = await runtime.settleRejectedSession(session);
      if (outcome !== "stale") await forgetAllThreads();
      return outcome;
    },
  };
  withCleanup.set(runtime, wrapped);
  return wrapped;
}

/** 测试隔离：清空注册表、预取票、所有者观察与 runtime 包装缓存（包里的副本端口绑定随注册表一起清，下次 `useBotRuntime` 重绑）。 */
export function resetThreadStoresForTest(): void {
  prefetched.clear();
  observedOwner = undefined;
  withCleanup = new WeakMap();
  resetConversationStoresForTest();
}
