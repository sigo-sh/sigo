import type { WebSocketHandlers } from "agents/websockets";
import type { UIMessage } from "ai";

import {
  parseThreadCursor,
  planThreadDelta,
  planThreadSync,
  THREAD_DELTA_FRAME,
  THREAD_SINCE_PARAM,
  THREAD_SYNC_FRAME,
  type ThreadDeltaFrame,
  type ThreadHead,
  type ThreadSyncFrame,
} from "@sigla/bot/server";

import { mergeConnectionState } from "./connectionState";

type Connection = Parameters<NonNullable<WebSocketHandlers["onConnect"]>>[0];

/** 连接 state 上本切面的键（与 `SessionConnections` 的会话标识并存，两边都合并写）。 */
const STATE_KEY = "threadSync";

/**
 * 每条 v2 连接的同步态（存 `connection.state`，hibernation 持久化）：
 * - `readBoundary`：连上时 markRead **之前**的 `last_read_at`（[[未读分界]]）；
 * - `cursor`：已推到的线程版本号；null = 还没推过同步帧。
 */
interface ThreadSyncState {
  readonly readBoundary: string | null;
  readonly cursor: number | null;
}

export interface ThreadSyncDeps {
  head(botId: string): ThreadHead;
  /** 冷归档非空（热尾之前还有历史，reset 帧的 `hasOlder` 要看它，SIGLA-2069）。 */
  archived(botId: string): boolean;
  /** 版本号大于 `since` 的消息 id（按版本先后、至多 `limit` 条）。 */
  changedSince(botId: string, since: number, limit: number): readonly string[];
  /** 给客户端的消息：挂回执 + Run 摘要（只投影要发出的那几条）。 */
  project(botId: string, messages: UIMessage[]): unknown[];
  /** 每发出一帧同步帧回报一次（运营日志：核对首推大小与线程长度无关，ADR-0229 验收）。 */
  onSyncSent(stats: ThreadSyncStats): void;
}

/** 一帧同步帧的度量：只有数字，不含消息内容。 */
export interface ThreadSyncStats {
  readonly mode: "delta" | "reset";
  /** 帧里的消息条数。 */
  readonly messages: number;
  /** 帧的 UTF-8 字节数。 */
  readonly bytes: number;
  /** 这次推送时整条线程的消息数。 */
  readonly threadLength: number;
}

/** 连上时记下未读分界（BotRouter 在 ThinkChat.onConnect 之前调，早于 connect 快照）。 */
export function recordReadBoundary(connection: Connection, readBoundary: string | null): void {
  writeState(connection, { readBoundary, cursor: null });
}

/**
 * 发往 v2 连接的一帧线程快照（`cf_agent_chat_messages`）→ `sigla_thread_sync`（connect 那帧，或游标不可用时）/
 * `sigla_thread_delta`（其余）。回要发出的帧原文；null = 不发（变更集为空）。发出即把这条连接的游标推到当前版本。
 */
export function threadFrameFor(
  connection: Connection,
  botId: string,
  snapshot: { readonly messages: readonly UIMessage[]; readonly connect: boolean },
  deps: ThreadSyncDeps,
): string | null {
  const state = stateOf(connection);
  const head = deps.head(botId);
  const input = {
    messages: snapshot.messages,
    archived: deps.archived(botId),
    head,
    changedSince: (since: number, limit: number) => deps.changedSince(botId, since, limit),
  };
  const plan = snapshot.connect
    ? planThreadSync({
        ...input,
        since: parseThreadCursor(searchParamOf(connection, THREAD_SINCE_PARAM)),
      })
    : planThreadDelta({ ...input, cursor: state.cursor });
  writeState(connection, { ...state, cursor: head.version });
  const messages = deps.project(botId, plan.messages);
  const sync = (frame: ThreadSyncFrame): string => {
    const raw = JSON.stringify(frame);
    deps.onSyncSent({
      mode: frame.mode,
      messages: messages.length,
      bytes: new TextEncoder().encode(raw).byteLength,
      threadLength: snapshot.messages.length,
    });
    return raw;
  };
  if (plan.kind === "reset") {
    return sync({
      type: THREAD_SYNC_FRAME,
      mode: "reset",
      messages,
      version: head.version,
      hasOlder: plan.hasOlder,
      readBoundary: state.readBoundary,
    });
  }
  if (snapshot.connect) {
    return sync({
      type: THREAD_SYNC_FRAME,
      mode: "delta",
      messages,
      version: head.version,
      readBoundary: state.readBoundary,
    });
  }
  if (messages.length === 0) return null;
  const frame: ThreadDeltaFrame = { type: THREAD_DELTA_FRAME, messages, version: head.version };
  return JSON.stringify(frame);
}

function searchParamOf(connection: Connection, name: string): string | null {
  return connection.uri ? new URL(connection.uri).searchParams.get(name) : null;
}

function stateOf(connection: Connection): ThreadSyncState {
  const state: unknown = connection.state;
  const slot =
    typeof state === "object" && state !== null && STATE_KEY in state
      ? (state as Record<string, unknown>)[STATE_KEY]
      : null;
  if (typeof slot !== "object" || slot === null) return { readBoundary: null, cursor: null };
  const { readBoundary, cursor } = slot as Record<string, unknown>;
  return {
    readBoundary: typeof readBoundary === "string" ? readBoundary : null,
    cursor: typeof cursor === "number" ? cursor : null,
  };
}

function writeState(connection: Connection, next: ThreadSyncState): void {
  mergeConnectionState(connection, { [STATE_KEY]: next });
}
