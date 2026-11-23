// Bot 线程的连接器（ADR-0237 决策 2，承 ADR-0229 §2–§3）：把 `agents` WS 上的 `sigla_thread_*` 帧与 `loadOlder` RPC
// 适配成 `@sigla/conversation-store` 的连接器契约。socket 本身由 `<ThreadSync>` 里的 `useAgent` 建（连接要随屏需求开合，
// ADR-0130），这里只收帧、翻页、标已读。
import type { UIMessage } from "ai";

import type { ThreadSideFrame } from "@sigla/agent-tooling";
import {
  ConversationCursorLostError,
  type ConversationConnector,
  type ConversationCursor,
  type ConversationFrame,
} from "@sigla/conversation-store";

import {
  formatThreadCursor,
  LOAD_OLDER_METHOD,
  THREAD_SINCE_PARAM,
  THREAD_SYNC_FRAME,
} from "../../domain/value-objects/threadSyncProtocol";
import {
  decodeLoadOlderResult,
  decodeThreadFrame,
  type ThreadFrame,
} from "../../infrastructure/client/threadWire";

const THREAD_FRAME_MARK = "sigla_thread_";

/**
 * 连接器选项：线程帧之外的旁路帧（各能力在门里发布处理器，壳交进来：云电脑实时输出 / 机器状态 / 桌面动作确认只给人看；连接草稿结论是所有者状态推送）。
 * `sideFrames` 每帧现读（壳每次渲染可能给新数组，连接不跟着重建）；`thread` = 这条线程的会话 store，交给处理器当键。
 */
export interface BotThreadConnectorOptions {
  readonly sideFrames?: () => readonly ThreadSideFrame[];
  readonly thread?: object;
}

/** 旁路帧：认得的 `type` → 交给处理器并返回 true（解不开也吞掉）；不是这类帧 → false（交给线程帧处理）。 */
function routeSideFrame(data: string, options: BotThreadConnectorOptions): boolean {
  const candidates = (options.sideFrames?.() ?? []).filter((frame) => data.includes(frame.type));
  if (candidates.length === 0) return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    return true;
  }
  const type =
    typeof parsed === "object" && parsed !== null ? (parsed as { type?: unknown }).type : undefined;
  const handler = candidates.find((frame) => frame.type === type);
  if (handler === undefined) return false;
  handler.handle(parsed, options.thread ?? {});
  return true;
}

export type BotThreadConnector = ConversationConnector<UIMessage, string | null>;

/** `<ThreadSync>` 拿到的 socket 最小面（`useAgent` 的返回值满足）。 */
export interface BotThreadSocket {
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  addEventListener(type: "open" | "close", listener: () => void): void;
  removeEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  removeEventListener(type: "open" | "close", listener: () => void): void;
  readonly readyState: number;
  readonly OPEN: number;
  call(method: string, args: unknown[]): Promise<unknown>;
}

/**
 * 握手参数走升级 URL（spike 结论，ADR-0229 后果）：`since=<lastId>:<version>`，
 * 没有本地副本时不带。
 */
export function threadHandshakeQuery(since: ConversationCursor | null): Record<string, string> {
  return {
    ...(since === null ? {} : { [THREAD_SINCE_PARAM]: formatThreadCursor(since) }),
  };
}

/** wire 帧 → 契约帧（`sigla_thread_sync` → sync、`sigla_thread_delta` → delta）。 */
export function toConversationFrame(
  frame: ThreadFrame,
): ConversationFrame<UIMessage, string | null> {
  return frame.type === THREAD_SYNC_FRAME
    ? { ...frame, kind: "sync" }
    : { ...frame, kind: "delta" };
}

export function createBotThreadConnector(
  socket: BotThreadSocket,
  options: BotThreadConnectorOptions = {},
): BotThreadConnector {
  return {
    // `since` 已随 `threadHandshakeQuery` 上了升级 URL（socket 由 useAgent 建），这里只接管帧与开合
    handshake: (_since, sink) => {
      const onMessage = (event: MessageEvent) => {
        if (typeof event.data !== "string") return;
        // 实时输出 / 机器状态是旁路帧（不进线程 store）：先认它，再走线程帧
        if (routeSideFrame(event.data, options)) return;
        if (!event.data.includes(THREAD_FRAME_MARK)) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(event.data);
        } catch {
          return;
        }
        const frame = decodeThreadFrame(parsed);
        if (frame === null) {
          console.warn("[Bot thread] Dropped a malformed thread frame");
          return;
        }
        sink.onFrame(toConversationFrame(frame));
      };
      const onOpen = () => sink.onConnected(true);
      const onClose = () => sink.onConnected(false);
      sink.onConnected(socket.readyState === socket.OPEN);
      socket.addEventListener("message", onMessage);
      socket.addEventListener("open", onOpen);
      socket.addEventListener("close", onClose);
      return () => {
        socket.removeEventListener("message", onMessage);
        socket.removeEventListener("open", onOpen);
        socket.removeEventListener("close", onClose);
      };
    },
    // ADR-0229 §3：`agent.call("loadOlder", [最早一条 id, 50])`；`cursor_not_found` = 游标不在线程里
    loadOlder: async (oldest, limit) => {
      let raw: unknown;
      try {
        raw = await socket.call(LOAD_OLDER_METHOD, [oldest.id, limit]);
      } catch (error) {
        if (error instanceof Error && error.message === "cursor_not_found")
          throw new ConversationCursorLostError();
        throw error;
      }
      const result = decodeLoadOlderResult(raw);
      if (result === null) throw new Error("malformed loadOlder result");
      return result;
    },
    // 服务端在 WS 连上时自己 `markRead`（ADR-0229 §2，`BotOwner.connectedOverWebSocket`）：分界与未读同源、多设备一致，
    // 客户端没有独立的阅读推进动作
    markRead: () => Promise.resolve(),
  };
}
