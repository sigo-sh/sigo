// 一条会话在设备上的状态机（ADR-0237 决策 1，承 ADR-0229 §1–§3 / ADR-0230；待发送队列见 ADR-0252 第 17 条）：同步态、消息、
// 分页、未读分界、阅读锚点、待发送队列。
// 纯 reducer——store 只负责把帧 / 副本 / 分页结果喂进来，判定全在这里。Bot 线程与社交频道同一份（原 `contexts/bot` 的
// `threadState`，SIGLA-1929 上提）。
//
// 同步态：
// - `hydrating`：壳注入了本地副本端口，正在读副本（这期间什么都还没有）；
// - `syncing`：副本已读完（可能为空）或没有副本端口，等这次连接的第一份同步帧——可以画副本，不能判空会话；
// - `synced`：收到过服务端同步帧。重连后不再回退：已同步过的会话继续显示，新同步帧到了按增量对账（回退会让空会话闪一下）。
import {
  CONVERSATION_PAGE_SIZE,
  type ConversationCursor,
  type ConversationDeltaFrame,
  type ConversationSyncFrame,
  type LoadOlderResult,
} from "../protocol/syncProtocol";
import {
  attemptOutgoingEntry,
  confirmOutgoingEntry,
  dropOutgoingEntry,
  enqueueOutgoingEntry,
  failOutgoingEntry,
  pruneOutgoingEntries,
  rejectOutgoingEntry,
  restoreOutgoingEntries,
  retryOutgoingEntry,
  type OutgoingEntry,
  type OutgoingEntryInput,
} from "./outgoing";

export type ConversationSyncState = "hydrating" | "syncing" | "synced";

/** [[阅读锚点]]：离开会话时视口所停的那条消息 + 它顶边相对视口顶边的偏移（px，壳自己的坐标系）。只在本设备记。 */
export interface ReadingAnchor {
  readonly messageId: string;
  readonly offset: number;
}

/** [[本地副本]]的载荷（ADR-0230 §1）：最近 {@link CONVERSATION_PAGE_SIZE} 条 + 版本号 + 阅读锚点 + 待发送队列。不存未读分界、票据、凭证。 */
export interface ConversationReplica<M> {
  readonly version: number;
  readonly messages: readonly M[];
  /** 副本之前还有没有更早的消息（截断过 / 服务端说有）：同步前的「加载更早」入口据此出现。 */
  readonly hasOlder: boolean;
  readonly readingAnchor: ReadingAnchor | null;
  /** 待发送队列（ADR-0252 第 17 条）：杀进程不丢，冷启动从队首续发。旧副本没有这个字段 = 空队列。 */
  readonly outbox?: readonly OutgoingEntry[];
}

export interface ConversationState<M, B> {
  readonly syncState: ConversationSyncState;
  readonly messages: readonly M[];
  readonly hasOlder: boolean;
  /** 最近一帧（或副本）带的会话版本号；null = 还没有任何来源。 */
  readonly version: number | null;
  /** 当前消息能否当增量游标：`loadOlder` 回「游标丢失」后作废，下次连接不带 since、拿 reset。 */
  readonly cursorValid: boolean;
  /** [[未读分界]]：最近一份同步帧带的；未同步 / 从未打开过 = null。形状由来源定（Bot ISO 时刻、社交 seq）。 */
  readonly readBoundary: B | null;
  readonly readingAnchor: ReadingAnchor | null;
  /** 待发送队列（与来源无关）：pending / failed / rejected / confirmed，顺序即发送顺序。 */
  readonly outbox: readonly OutgoingEntry[];
}

export type ConversationEvent<M, B> =
  | { readonly type: "replica_loaded"; readonly replica: ConversationReplica<M> | null }
  | { readonly type: "sync"; readonly frame: ConversationSyncFrame<M, B> }
  | { readonly type: "delta"; readonly frame: ConversationDeltaFrame<M> }
  | {
      readonly type: "older_loaded";
      /** 发起这次分页时的最早一条：store 的最早一条已经变了（reset 等）就丢弃这页。 */
      readonly beforeId: string;
      readonly result: LoadOlderResult<M>;
    }
  | { readonly type: "cursor_lost" }
  | { readonly type: "anchor_saved"; readonly anchor: ReadingAnchor | null }
  | { readonly type: "outgoing_enqueued"; readonly entry: OutgoingEntryInput }
  | {
      readonly type:
        "outgoing_confirmed" | "outgoing_failed" | "outgoing_retried" | "outgoing_rejected";
      readonly messageId: string;
      /** `outgoing_failed` / `outgoing_rejected` 用：失败原因 / 服务端拒收码。 */
      readonly error?: string;
    }
  | { readonly type: "outgoing_attempted"; readonly messageId: string }
  | { readonly type: "outgoing_dropped"; readonly messageId: string };

/** `hydrate` = 壳注入了本地副本端口、要先读副本。 */
export function initialConversationState<M, B>({
  hydrate,
}: {
  hydrate: boolean;
}): ConversationState<M, B> {
  return {
    syncState: hydrate ? "hydrating" : "syncing",
    messages: [],
    hasOlder: false,
    version: null,
    cursorValid: true,
    readBoundary: null,
    readingAnchor: null,
    outbox: [],
  };
}

export function reduceConversation<M extends { readonly id: string }, B>(
  state: ConversationState<M, B>,
  event: ConversationEvent<M, B>,
): ConversationState<M, B> {
  switch (event.type) {
    case "replica_loaded": {
      // 同步帧先到了：副本只会比它旧，作废
      if (state.syncState !== "hydrating") return state;
      const { replica } = event;
      if (replica === null) return { ...state, syncState: "syncing" };
      const echoed = new Set(replica.messages.map((message) => message.id));
      const restored = pruneOutgoingEntries(restoreOutgoingEntries(replica.outbox), echoed);
      // 读副本期间新入队的消息不在副本里：保留在后面，别被副本覆盖掉
      const known = new Set(restored.map((entry) => entry.messageId));
      const outbox = [...restored, ...state.outbox.filter((entry) => !known.has(entry.messageId))];
      return {
        ...state,
        syncState: "syncing",
        messages: replica.messages,
        hasOlder: replica.hasOlder,
        version: replica.version,
        cursorValid: true,
        readingAnchor: replica.readingAnchor,
        outbox,
      };
    }
    case "sync": {
      const { frame } = event;
      const base = {
        ...state,
        syncState: "synced" as const,
        version: frame.version,
        cursorValid: true,
        readBoundary: frame.readBoundary,
        // 服务端回显了这批消息（含自己刚发的）：队列里同 id 的条目已完成使命
        outbox: pruneOutgoingEntries(
          state.outbox,
          new Set(frame.messages.map((message) => message.id)),
        ),
      };
      // reset = 游标不连续：整份丢弃本地内容（含副本），以服务端最近一页为准（ADR-0230 §4）
      if (frame.mode === "reset")
        return { ...base, messages: frame.messages, hasOlder: frame.hasOlder };
      return { ...base, messages: mergeConversationMessages(state.messages, frame.messages) };
    }
    case "delta":
      return {
        ...state,
        messages: mergeConversationMessages(state.messages, event.frame.messages),
        version: event.frame.version,
        outbox: pruneOutgoingEntries(
          state.outbox,
          new Set(event.frame.messages.map((message) => message.id)),
        ),
      };
    case "older_loaded": {
      if (state.messages[0]?.id !== event.beforeId) return state;
      const known = new Set(state.messages.map((message) => message.id));
      const older = event.result.messages.filter((message) => !known.has(message.id));
      return { ...state, messages: [...older, ...state.messages], hasOlder: event.result.hasOlder };
    }
    case "cursor_lost":
      return { ...state, cursorValid: false };
    case "anchor_saved":
      return { ...state, readingAnchor: event.anchor };
    case "outgoing_enqueued": {
      const outbox = enqueueOutgoingEntry(state.outbox, event.entry);
      return outbox === state.outbox ? state : { ...state, outbox };
    }
    case "outgoing_attempted": {
      const outbox = attemptOutgoingEntry(state.outbox, event.messageId);
      return outbox === state.outbox ? state : { ...state, outbox };
    }
    case "outgoing_confirmed": {
      const outbox = confirmOutgoingEntry(state.outbox, event.messageId);
      return outbox === state.outbox ? state : { ...state, outbox };
    }
    case "outgoing_failed": {
      const outbox = failOutgoingEntry(state.outbox, event.messageId, event.error ?? "unknown");
      return outbox === state.outbox ? state : { ...state, outbox };
    }
    case "outgoing_retried": {
      const outbox = retryOutgoingEntry(state.outbox, event.messageId);
      return outbox === state.outbox ? state : { ...state, outbox };
    }
    case "outgoing_rejected": {
      const outbox = rejectOutgoingEntry(state.outbox, event.messageId, event.error ?? "unknown");
      return outbox === state.outbox ? state : { ...state, outbox };
    }
    case "outgoing_dropped": {
      const outbox = dropOutgoingEntry(state.outbox, event.messageId);
      return outbox === state.outbox ? state : { ...state, outbox };
    }
  }
}

/**
 * 增量合并：按 id 替换、新 id 按帧内顺序追加到末尾。活动路径线性、会话不删消息（软删也是替换），不会插到中间。
 * 没有新内容时返回原数组（引用不变，订阅方不重渲染）。
 */
export function mergeConversationMessages<M extends { readonly id: string }>(
  current: readonly M[],
  incoming: readonly M[],
): readonly M[] {
  if (incoming.length === 0) return current;
  const updates = new Map(incoming.map((message) => [message.id, message]));
  const merged = current.map((message) => {
    const next = updates.get(message.id);
    if (next === undefined) return message;
    updates.delete(message.id);
    return next;
  });
  return [...merged, ...updates.values()];
}

/** 这次（重）连带的增量游标：末条消息 id + 版本号；没有版本 / 没有消息 / 游标作废 → null（拿 reset）。 */
export function conversationCursorOf<M extends { readonly id: string }, B>(
  state: ConversationState<M, B>,
): ConversationCursor | null {
  const last = state.messages.at(-1);
  if (!state.cursorValid || state.version === null || last === undefined) return null;
  return { lastMessageId: last.id, version: state.version };
}

/** 写盘的副本：最近 {@link CONVERSATION_PAGE_SIZE} 条，截掉过就记 hasOlder；还没有版本号（没任何来源）→ null，不写。 */
export function replicaOf<M, B>(state: ConversationState<M, B>): ConversationReplica<M> | null {
  if (state.version === null) return null;
  return {
    version: state.version,
    messages: state.messages.slice(-CONVERSATION_PAGE_SIZE),
    hasOlder: state.hasOlder || state.messages.length > CONVERSATION_PAGE_SIZE,
    readingAnchor: state.readingAnchor,
    outbox: state.outbox,
  };
}
