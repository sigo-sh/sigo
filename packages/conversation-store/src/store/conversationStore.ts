// 每条会话一份外置 store（ADR-0237 决策 1，承 ADR-0229 §1；待发送队列见 ADR-0252 第 17 条）：两壳会话 UI 的唯一数据源。连接器只往里写帧与连接状态，UI 只读；
// 连接挂起不挡会话画面。判定（同步态机 / 合并 / 游标）在 `conversationState`，这里只管：
// - 注册表：按「所有者 × 会话键」各一份，本会话切回来首帧就是内容；换账户 / 登出整表丢弃；
// - [[本地副本]]：创建时读一次（hydrating → syncing），之后每次会话变了写回最近 50 条（ADR-0230）；
// - 连接器契约的驱动：握手游标现读、帧回流、`loadOlder` 游标丢失即作废并换代、`markRead` 转发。
//
// 来源专属的东西不在这里：Bot 的在途层 / 发送 / 票据预取住 `contexts/bot/src/headless`，社交的频道成员态住 `contexts/social`。
import { createStore, type StoreApi } from "zustand/vanilla";

import {
  formatConversationKey,
  type ConversationKey,
  type ConversationSource,
} from "../protocol/conversationKey";
import {
  CONVERSATION_PAGE_SIZE,
  ConversationCursorLostError,
  type ConversationConnector,
  type ConversationFrame,
} from "../protocol/syncProtocol";
import {
  conversationCursorOf,
  initialConversationState,
  reduceConversation,
  replicaOf,
  type ConversationEvent,
  type ConversationState,
  type ReadingAnchor,
} from "../state/conversationState";
import { isOutgoingQueued, type OutgoingEntry, type OutgoingEntryInput } from "../state/outgoing";
import type { ConversationReplicaPort } from "./replicaPort";

export interface ConversationStoreState<M, B> {
  readonly conversation: ConversationState<M, B>;
  /** 底层连接当前是开着的（连接器发布）。 */
  readonly connected: boolean;
  /** 连接器挂上后注册；挂起 / 卸载期间为 null（分页 / 标已读无操作）。 */
  readonly connector: ConversationConnector<M, B> | null;
  readonly loadingOlder: boolean;
}

export type ConversationStore<M, B> = StoreApi<ConversationStoreState<M, B>>;

type AnyStore = ConversationStore<{ readonly id: string }, unknown>;
type AnyPort = ConversationReplicaPort<{ readonly id: string }>;

interface Entry {
  readonly owner: string;
  readonly key: ConversationKey;
  readonly store: AnyStore;
  readonly port: AnyPort | null;
  /** 副本读完（或没有副本端口）即落定；连接器握手前等它，`since` 才带得上副本的游标。 */
  readonly hydrated: Promise<void>;
  /** `hydrated` 已落定（同步可读：已落定时握手不必再等一个 microtask，帧订阅与挂载同步）。 */
  settled: boolean;
  /** 换一代连接（关掉当前握手、按最新状态重开）；没有在跑的同步驱动时为 null。 */
  reopen: (() => void) | null;
}

const entries = new Map<string, Entry>();
const byStore = new WeakMap<AnyStore, Entry>();
const listeners = new Set<() => void>();
/** 各来源注入的副本端口（null = 该来源只用内存）。 */
const replicaPorts = new Map<ConversationSource, AnyPort | null>();

const entryKey = (owner: string, key: ConversationKey) => `${owner}\n${formatConversationKey(key)}`;

/**
 * 某来源的副本端口由其 context 在拿到壳 runtime 时绑定一次（Bot 在 `useBotRuntime`）。再次绑定同一来源替换之。
 * 清全部副本时每个已绑定的端口都清——冷启动就是登出态时也要清得到上次留下的副本，所以端口必须先于 store 存在。
 */
export function bindConversationReplica<M extends { readonly id: string }>(
  source: ConversationSource,
  port: ConversationReplicaPort<M> | null,
): void {
  replicaPorts.set(source, port as AnyPort | null);
}

/** 注册表增删的订阅（React 侧据此在被清掉后换到新 store）。 */
export function subscribeConversationRegistry(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emitRegistry(): void {
  for (const listener of listeners) listener();
}

/** 取（没有就建）某会话的 store；新建时该来源有副本端口就先读副本。 */
export function conversationStoreFor<M extends { readonly id: string }, B>(
  owner: string,
  key: ConversationKey,
): ConversationStore<M, B> {
  const id = entryKey(owner, key);
  const existing = entries.get(id);
  if (existing !== undefined) return existing.store as unknown as ConversationStore<M, B>;
  const port = replicaPorts.get(key.source) ?? null;
  const store: AnyStore = createStore<ConversationStoreState<{ readonly id: string }, unknown>>(
    () => ({
      conversation: initialConversationState({ hydrate: port !== null }),
      connected: false,
      connector: null,
      loadingOlder: false,
    }),
  );
  const hydrated =
    port === null
      ? Promise.resolve()
      : port.read(owner, formatConversationKey(key)).then(
          (replica) => dispatch(store, { type: "replica_loaded", replica }, { persist: false }),
          (error: unknown) => {
            // 读不出（密钥失效 / 损坏）= 没有副本：照常等同步，不挡会话
            console.warn("[Conversation] Local replica unreadable", error);
            dispatch(store, { type: "replica_loaded", replica: null }, { persist: false });
          },
        );
  const entry: Entry = { owner, key, store, port, hydrated, settled: port === null, reopen: null };
  void hydrated.then(() => {
    entry.settled = true;
    // 读副本期间入队的消息不在副本里：读完立刻补写一次，别等下一次状态变化（杀进程就丢）
    if (store.getState().conversation.outbox.length > 0) persistReplica(store);
  });
  entries.set(id, entry);
  byStore.set(store, entry);
  return store as unknown as ConversationStore<M, B>;
}

/** 副本读完（没有副本端口 / store 已被清掉 → 立即落定）。 */
export function conversationHydrated<M, B>(store: ConversationStore<M, B>): Promise<void> {
  return byStore.get(store as unknown as AnyStore)?.hydrated ?? Promise.resolve();
}

/** 取已存在的 store（没有就 null，不新建）；清空记录这类要顺手复位已打开线程的动作按它找。 */
export function findConversationStore<M extends { readonly id: string }, B>(
  owner: string,
  key: ConversationKey,
): ConversationStore<M, B> | null {
  const entry = entries.get(entryKey(owner, key));
  return entry === undefined ? null : (entry.store as unknown as ConversationStore<M, B>);
}

function isLive(entry: Entry): boolean {
  return entries.get(entryKey(entry.owner, entry.key)) === entry;
}

function dispatch<M extends { readonly id: string }, B>(
  store: ConversationStore<M, B>,
  event: ConversationEvent<M, B>,
  { persist }: { persist: boolean },
): void {
  const before = store.getState().conversation;
  const conversation = reduceConversation(before, event);
  if (conversation === before) return;
  store.setState({ conversation });
  if (persist) persistReplica(store);
}

/** 写回副本：store 已被清掉（登出 / 删会话）就不写，免得把刚清的副本又写回去。 */
function persistReplica<M, B>(store: ConversationStore<M, B>): void {
  const entry = byStore.get(store as unknown as AnyStore);
  if (entry === undefined || entry.port === null || !isLive(entry)) return;
  const state = store.getState().conversation;
  if (state.syncState === "hydrating") return;
  const replica = replicaOf(state);
  if (replica === null) return;
  entry.port
    .write(
      entry.owner,
      formatConversationKey(entry.key),
      replica as unknown as Parameters<AnyPort["write"]>[2],
    )
    .catch((error: unknown) => {
      console.warn("[Conversation] Local replica write failed", error);
    });
}

/** 服务端帧进 store（连接器调）。 */
export function applyConversationFrame<M extends { readonly id: string }, B>(
  store: ConversationStore<M, B>,
  frame: ConversationFrame<M, B>,
): void {
  // 回显即确认：先清「等确认」集合再落状态——订阅方（来源的队列驱动）据此接着发下一条；
  // 顺手把内存里的「等确认」清掉，别让已完成的 id 拦住队尾。
  forgetEchoedAwaiting(
    store as unknown as AnyStore,
    frame.messages.map((message) => message.id),
  );
  dispatch(store, frame.kind === "sync" ? { type: "sync", frame } : { type: "delta", frame }, {
    persist: true,
  });
}

/** 离开会话时记下视口所停的消息（壳在卸载 / 切走时调）；null = 停在底部（下次贴底）。 */
export function saveReadingAnchor<M extends { readonly id: string }, B>(
  store: ConversationStore<M, B>,
  anchor: ReadingAnchor | null,
): void {
  dispatch(store, { type: "anchor_saved", anchor }, { persist: true });
}

/** 连接开合（值没变不写）。断线时清掉「等确认」集合：重连后 pending 的条目要能重发。 */
export function publishConnected<M, B>(store: ConversationStore<M, B>, connected: boolean): void {
  if (store.getState().connected === connected) return;
  if (!connected) awaitingAck.delete(store as unknown as AnyStore);
  store.setState({ connected });
}

/**
 * 连接器挂上时注册，返回注销（只注销自己注册的那份）。不碰 `connected`：连接器对象可能随渲染换代而底层连接一直开着，
 * 连接开合只归 {@link publishConnected}。
 */
export function attachConnector<M, B>(
  store: ConversationStore<M, B>,
  connector: ConversationConnector<M, B>,
): () => void {
  store.setState({ connector });
  return () => {
    if (store.getState().connector !== connector) return;
    store.setState({ connector: null });
  };
}

/**
 * 驱动一个连接器：等副本读完 → 现读增量游标 → 握手建流（帧与连接状态回流 store）→ 注册连接器。返回停止函数。
 * 停止后迟到的帧不再进 store（流已关），连接状态记成未连上。
 */
export function startConversationSync<M extends { readonly id: string }, B>(
  store: ConversationStore<M, B>,
  connector: ConversationConnector<M, B>,
): () => void {
  let stopped = false;
  let close: (() => void) | null = null;
  const detach = attachConnector(store, connector);
  const entry = byStore.get(store as unknown as AnyStore);
  /** 换一代连接：先关掉当前这代（旧流的迟到帧不再进 store），再按最新游标重新握手。 */
  const reopen = () => {
    if (stopped) return;
    close?.();
    close = connector.handshake(conversationCursorOf(store.getState().conversation), {
      onFrame: (frame) => {
        if (!stopped) applyConversationFrame(store, frame);
      },
      onConnected: (connected) => {
        if (!stopped) publishConnected(store, connected);
      },
    });
  };
  // `resyncConversation` 靠它让已打开的线程立刻换一代连接（清空记录后拿权威 reset）。
  if (entry !== undefined) entry.reopen = reopen;
  if (entry === undefined || entry.settled) reopen();
  else void entry.hydrated.then(reopen);
  return () => {
    stopped = true;
    close?.();
    if (entry !== undefined && entry.reopen === reopen) entry.reopen = null;
    detach();
    publishConnected(store, false);
  };
}

/**
 * 让已打开的线程跟读服务端的权威状态（SIGLA-2225 清空记录）：作废增量游标——下一次握手不带 `since`，服务端回
 * 一份按本成员清空游标裁过的 reset——并立刻换一代连接。线程没开着 / 副本还在读时只作废游标，首帧握手自然拿 reset。
 */
export function resyncConversation<M extends { readonly id: string }, B>(
  store: ConversationStore<M, B>,
): void {
  dispatch(store, { type: "cursor_lost" }, { persist: false });
  const entry = byStore.get(store as unknown as AnyStore);
  // 副本没读完时首帧握手还没发生；那次握手会读到刚作废的游标，不必再挤一代连接。
  if (entry !== undefined && entry.settled) entry.reopen?.();
}

/**
 * 往前翻一页（ADR-0229 §3 / ADR-0235）：最早一条之前的 {@link CONVERSATION_PAGE_SIZE} 条。游标已不在会话里
 *（{@link ConversationCursorLostError}）→ 作废游标，由调用方换一代连接拿 reset（返回 `"cursor_lost"`）。
 */
export async function loadOlderConversation<M extends { readonly id: string }, B>(
  store: ConversationStore<M, B>,
): Promise<"loaded" | "cursor_lost" | "skipped"> {
  const { conversation, connector, loadingOlder } = store.getState();
  const oldest = conversation.messages[0];
  if (loadingOlder || !conversation.hasOlder || connector === null || oldest === undefined)
    return "skipped";
  store.setState({ loadingOlder: true });
  try {
    const result = await connector.loadOlder(oldest, CONVERSATION_PAGE_SIZE);
    dispatch(store, { type: "older_loaded", beforeId: oldest.id, result }, { persist: false });
    return "loaded";
  } catch (error) {
    if (error instanceof ConversationCursorLostError) {
      dispatch(store, { type: "cursor_lost" }, { persist: false });
      return "cursor_lost";
    }
    console.warn("[Conversation] loadOlder failed", error);
    return "skipped";
  } finally {
    store.setState({ loadingOlder: false });
  }
}

/** 阅读推进到某条消息（连接器未挂上 / 这条不在 store 里时无操作）。 */
export async function markConversationRead<M extends { readonly id: string }, B>(
  store: ConversationStore<M, B>,
  messageId: string,
): Promise<void> {
  const { connector, conversation } = store.getState();
  const message = conversation.messages.find((item) => item.id === messageId);
  if (connector === null || message === undefined) return;
  try {
    await connector.markRead(message);
  } catch (error) {
    // 阅读推进失败（离线 / 传输错）不影响会话画面：下次打开再对账
    console.warn("[Conversation] markRead failed", error);
  }
}

// ── 待发送队列（ADR-0252 第 17 条，修订 ADR-0237 决策 6）────────────────────────────────────────────────

/** 入队；同 `messageId` 已有条目时无操作（幂等去重）。落副本，杀进程不丢。 */
export function enqueueOutgoing<M extends { readonly id: string }, B>(
  store: ConversationStore<M, B>,
  entry: OutgoingEntryInput,
): void {
  dispatch(store, { type: "outgoing_enqueued", entry }, { persist: true });
}

/** 记一次发送尝试。 */
export function markOutgoingAttempted<M extends { readonly id: string }, B>(
  store: ConversationStore<M, B>,
  messageId: string,
): void {
  dispatch(store, { type: "outgoing_attempted", messageId }, { persist: true });
}

/** 服务端确认（线程回显同 id 也会自动清掉）。 */
export function markOutgoingConfirmed<M extends { readonly id: string }, B>(
  store: ConversationStore<M, B>,
  messageId: string,
): void {
  settleAwaiting(store as unknown as AnyStore, messageId);
  dispatch(store, { type: "outgoing_confirmed", messageId }, { persist: true });
}

/** 发送失败：等来源重试（重试复用同一个 `messageId`，服务端按它幂等）。 */
export function markOutgoingFailed<M extends { readonly id: string }, B>(
  store: ConversationStore<M, B>,
  messageId: string,
  error: string,
): void {
  settleAwaiting(store as unknown as AnyStore, messageId);
  dispatch(store, { type: "outgoing_failed", messageId, error }, { persist: true });
}

/** `failed` → `pending`（队首失败会挡住后面的消息；重试后从它继续）。 */
export function retryOutgoing<M extends { readonly id: string }, B>(
  store: ConversationStore<M, B>,
  messageId: string,
): void {
  settleAwaiting(store as unknown as AnyStore, messageId);
  dispatch(store, { type: "outgoing_retried", messageId }, { persist: true });
}

/**
 * 服务端策略性拒收（屏蔽 / 对方注销 / 密钥命中）：落终态 `rejected`——重连不重排、手动重试无效，
 * 但条目留着，线程画「未送达」而不是静默消失（SIGLA-2226）。
 */
export function markOutgoingRejected<M extends { readonly id: string }, B>(
  store: ConversationStore<M, B>,
  messageId: string,
  error: string,
): void {
  settleAwaiting(store as unknown as AnyStore, messageId);
  dispatch(store, { type: "outgoing_rejected", messageId, error }, { persist: true });
}

/** 丢弃一条：被拒 / 用户撤销 / 载荷损坏。 */
export function dropOutgoing<M extends { readonly id: string }, B>(
  store: ConversationStore<M, B>,
  messageId: string,
): void {
  settleAwaiting(store as unknown as AnyStore, messageId);
  dispatch(store, { type: "outgoing_dropped", messageId }, { persist: true });
}

/**
 * 丢掉全部未被送达的终态条目（清空记录 / 用户删掉一条失败的本地记录）：只动 `rejected`，
 * 排队中 / 失败待重试的照旧（SIGLA-2226）。
 */
export function dropRejectedOutgoing<M extends { readonly id: string }, B>(
  store: ConversationStore<M, B>,
): void {
  for (const entry of store.getState().conversation.outbox) {
    if (entry.status === "rejected") dropOutgoing(store, entry.messageId);
  }
}

/** 当前队列快照（引用稳定：没变就是同一个数组）。 */
export function outgoingOf<M extends { readonly id: string }, B>(
  store: ConversationStore<M, B>,
): readonly OutgoingEntry[] {
  return store.getState().conversation.outbox;
}

// ── 已发出、等服务端确认的条目（内存态，不落副本）：同一会话一次只等在飞的一条，保证顺序 ──────────────────
const awaitingAck = new WeakMap<AnyStore, Set<string>>();

function awaitingFor(store: AnyStore): Set<string> {
  const existing = awaitingAck.get(store);
  if (existing !== undefined) return existing;
  const created = new Set<string>();
  awaitingAck.set(store, created);
  return created;
}

function settleAwaiting(store: AnyStore, messageId: string): void {
  awaitingAck.get(store)?.delete(messageId);
}

function forgetEchoedAwaiting(store: AnyStore, messageIds: readonly string[]): void {
  const awaiting = awaitingAck.get(store);
  if (awaiting === undefined) return;
  for (const messageId of messageIds) awaiting.delete(messageId);
}

/** 连接恢复时把 `failed` 重新排队（网络失败不该要用户手点重试）。返回恢复的条数。 */
export function retryFailedOutgoing<M extends { readonly id: string }, B>(
  store: ConversationStore<M, B>,
): number {
  const failed = store.getState().conversation.outbox.filter((entry) => entry.status === "failed");
  for (const entry of failed) retryOutgoing(store, entry.messageId);
  return failed.length;
}

export type OutgoingFlushOutcome = "idle" | "offline" | "blocked" | "busy" | "sent" | "failed";

/** 同一 store 同时只有一条在飞：避免重复 send / 打乱顺序。 */
const flushing = new WeakSet<AnyStore>();

/**
 * 发队首一条（按序、一次一条）：离线 → `offline`；队首失败 → `blocked`（等重试）；等上一条服务端确认 → `blocked`；
 * 发出 → `sent`（仍是 `pending`，等服务端回显 / 显式确认）。`send` 抛错即标 `failed` 并停在这里，后面的消息不越过它。
 */
export async function flushNextOutgoing<M extends { readonly id: string }, B>(
  store: ConversationStore<M, B>,
  send: (entry: OutgoingEntry) => Promise<void>,
): Promise<OutgoingFlushOutcome> {
  const anyStore = store as unknown as AnyStore;
  if (flushing.has(anyStore)) return "busy";
  if (!store.getState().connected) return "offline";
  const head = store.getState().conversation.outbox.find(isOutgoingQueued);
  if (head === undefined) return "idle";
  if (head.status === "failed") return "blocked";
  if (awaitingAck.get(anyStore)?.has(head.messageId) === true) return "blocked";

  flushing.add(anyStore);
  markOutgoingAttempted(store, head.messageId);
  try {
    await send(head);
  } catch (error) {
    markOutgoingFailed(
      store,
      head.messageId,
      error instanceof Error ? error.message : String(error),
    );
    return "failed";
  } finally {
    flushing.delete(anyStore);
  }
  // 发出了不等于服务端确认：等线程回显（或来源显式 markOutgoingConfirmed）才落 confirmed。
  // 在确认前不越过它发下一条，顺序与幂等都在。来源在 `send` 里就把它落成终态（rejected）的，不必等。
  if (
    store
      .getState()
      .conversation.outbox.some(
        (entry) => entry.messageId === head.messageId && entry.status === "pending",
      )
  ) {
    awaitingFor(anyStore).add(head.messageId);
  }
  return "sent";
}

/** 按序把队列发到队首失败 / 离线为止；返回成功发出的条数。 */
export async function flushOutgoing<M extends { readonly id: string }, B>(
  store: ConversationStore<M, B>,
  send: (entry: OutgoingEntry) => Promise<void>,
): Promise<number> {
  let sent = 0;
  for (;;) {
    const outcome = await flushNextOutgoing(store, send);
    if (outcome !== "sent") return sent;
    sent += 1;
  }
}

// ── 清除（ADR-0230 §4）──────────────────────────────────────────────────────────────────────────────────

/** 一条会话没了（bot 被删 / 退群）：丢它的内存 store 与副本。 */
export async function forgetConversation(owner: string, key: ConversationKey): Promise<void> {
  const entry = entries.get(entryKey(owner, key));
  if (entries.delete(entryKey(owner, key))) emitRegistry();
  const port = entry?.port ?? replicaPorts.get(key.source) ?? null;
  await port?.remove(owner, formatConversationKey(key));
}

/** 登出 / 会话被拒 / 切换账户：丢全部内存 store 与本机全部副本（每个已绑定的来源端口都清）。 */
export async function forgetAllConversations(): Promise<void> {
  if (entries.size > 0) {
    entries.clear();
    emitRegistry();
  }
  const ports = new Set([...replicaPorts.values()].filter((port) => port !== null));
  await Promise.all([...ports].map((port) => port.clear()));
}

let observedOwner: string | null | undefined;

/**
 * 当前所有者（壳在装配根观察）：换了账户、或登出（null）→ 全清。进程内第一次观察到的是某个所有者时不清——那正是冷启动要用
 * 副本的时刻；第一次就是登出态则清（上次登出时 App 不在跑）。
 */
export async function observeConversationOwner(owner: string | null): Promise<void> {
  const previous = observedOwner;
  observedOwner = owner;
  if (previous === owner) return;
  if (previous !== undefined || owner === null) await forgetAllConversations();
}

/** 测试隔离：清空注册表、副本端口绑定与所有者观察。 */
export function resetConversationStoresForTest(): void {
  entries.clear();
  replicaPorts.clear();
  observedOwner = undefined;
  emitRegistry();
}
