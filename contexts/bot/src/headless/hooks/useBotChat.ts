// 一个 bot 线程的读写面（SIGLA-1656 → SIGLA-1897）：UI 只读外置线程 store（`threadStore`），连接在 `<ThreadSync>`。
// 本文件另有连接的「代」（`useConnectionGeneration`）：失去屏需求（切走 tab / 进后台，ADR-0130）即断开 WS（屏常驻、线程
// 留在屏上），服务端 Run 照跑；重获时开**新一代**连接（换新票）而不是 `reconnect()`：一次性票下 `reconnect()` 复用已兑掉
// 的那张，必然先被拒一次再走自动重连。
import { startTransition, useEffect, useState } from "react";
import type { UIMessage } from "ai";
import { useStore } from "zustand";

import type { SkillRef } from "@sigla/agent-tooling";
import type { ChatOpResult } from "@sigla/chat-kernel";
import {
  isEmptyConversation,
  loadOlderConversation,
  saveReadingAnchor,
  type ConversationSyncState,
  type ReadingAnchor,
} from "@sigla/conversation-store";

import { threadViewOf } from "../../domain/calculators/threadView";
import type { ChatAttachment } from "../../domain/value-objects/chatAttachment";
import type { ChatRejectReason } from "../../domain/value-objects/chatProtocol";
import type { BotOwnerSession, BotVisibility } from "../../infrastructure/client/botRuntime";
import { useBotRuntime } from "../providers/botRuntimeSlot";
import {
  botOutgoingPayloadOf,
  threadLiveStoreFor,
  type BotReplyDraft,
} from "../thread/threadStore";
import { useThreadStore } from "../thread/useThreadStore";

/**
 * 连接的「代」：离屏（屏失焦 / 进后台）这一刻解除就绪；回到屏上（聚焦且前台）时在 transition 里换代并恢复就绪——
 * 新一代的票据现换，换票期间 transition 让旧线程留在屏上，不闪 Suspense fallback。
 * 前后台信号来自壳注入的 `runtime.visibility`；「屏是否在眼前」（导航焦点 / 路由激活）由壳经 `screen` 信号传入
 * （须引用稳定，否则每次渲染都重订阅）。只认**事件**：屏需求本身由壳的需求闸判，这里只决定「何时换代」。
 */
export interface BotConnectionGeneration {
  /** 本次挂载的缓存键：重新进来的连接不会捡到上一次挂载已兑掉的票。 */
  readonly mountId: string;
  readonly generation: number;
  readonly armed: boolean;
  readonly renew: () => void;
}

/**
 * 🔴 必须挂在 Suspense 边界**外面**（调用方传进 `<ThreadSync>`）：useAgent 的异步 query 在首挂载时挂起，
 * 未提交的挂载不保留 state——`mountId` / 代号若在边界里面，每次重试都是新值 ⇒ 新缓存键 ⇒ 再换一张票 ⇒
 * 再挂起，无限换票（阶段 2 模拟器实测：只见 `POST /ws-ticket` 刷屏、从不发 `/ws`）。
 */
export function useConnectionGeneration(screen?: BotVisibility): BotConnectionGeneration {
  const runtime = useBotRuntime();
  const [mountId] = useState(runtime.randomId);
  const [state, setState] = useState({ generation: 0, armed: true });
  const renew = () =>
    startTransition(() => setState((prev) => ({ generation: prev.generation + 1, armed: true })));

  useEffect(() => {
    // 以事件载荷为准（blur 回调里 `isFocused()` 可能还没翻）；初值才读当前状态
    let app = runtime.visibility.isVisible();
    let onScreen = screen?.isVisible() ?? true;
    const sync = () => {
      if (!(app && onScreen)) {
        setState((prev) => (prev.armed ? { ...prev, armed: false } : prev));
        return;
      }
      startTransition(() =>
        setState((prev) => (prev.armed ? prev : { generation: prev.generation + 1, armed: true })),
      );
    };
    const offApp = runtime.visibility.subscribe((visible) => {
      app = visible;
      sync();
    });
    const offScreen = screen?.subscribe((visible) => {
      onScreen = visible;
      sync();
    });
    return () => {
      offApp();
      offScreen?.();
    };
  }, [runtime, screen]);

  return { mountId, generation: state.generation, armed: state.armed, renew };
}

export interface BotChat {
  /** [[已同步]]与否：`hydrating`（读副本中）/ `syncing`（可画副本，不能判空）/ `synced`。 */
  readonly syncState: ConversationSyncState;
  /** 视图 = store ⊕ 在途层（正在发送 / 流式的消息）。 */
  readonly messages: readonly UIMessage[];
  /** [[空线程]]：已同步 && 0 条 && 没有更早的——只有这时才渲染起手提示。 */
  readonly isEmpty: boolean;
  readonly hasOlder: boolean;
  readonly loadingOlder: boolean;
  /** 往前翻一页（列表滚到顶时调）；没有更早的 / 在翻 / 未连上时无操作。 */
  readonly loadOlder: () => void;
  /** [[未读分界]]时刻（交给 `unreadDividerOf` 定位分界线）。 */
  readonly readBoundary: string | null;
  /** [[阅读锚点]]（交给 `landingOf` 决定首次落点）。 */
  readonly readingAnchor: ReadingAnchor | null;
  /** 离开线程时记下视口所停的消息；null = 停在底部。 */
  readonly saveReadingAnchor: (anchor: ReadingAnchor | null) => void;
  /** 连接器已挂上且 WS 开着：可以发送（否则发送按钮置灰，输入框照常可打字）。 */
  readonly ready: boolean;
  /**
   * `attachments`：页面上下文（只领域 ID，SIGLA-1816）；只随这一条消息走，不沿用。
   * `replyTo`：回复某条消息（SIG-250）；服务端校验目标、拍快照并注入本轮模型上下文。
   */
  readonly send: (
    text: string,
    attachments?: readonly ChatAttachment[],
    skillMentions?: readonly SkillRef[],
    replyTo?: BotReplyDraft,
  ) => void;
  /** 加 / 取消一个表情（SIG-250，作为给 bot 的反馈）；成功 null，失败回服务端的错误码。 */
  readonly react: (messageId: string, emoji: string) => Promise<ChatOpResult>;
  /** 编辑自己的一条消息（SIG-256）；成功 null，失败回服务端的错误码（时限 / 墓碑 / 非本人）。 */
  readonly edit: (messageId: string, text: string) => Promise<ChatOpResult>;
  /** 撤回自己的一条消息（SIG-256）；成功 null，失败回服务端的错误码。 */
  readonly remove: (messageId: string) => Promise<ChatOpResult>;
  readonly stop: () => void;
  /** 提交中 / 流式中 / 断线续流中：显示取消、禁用发送。 */
  readonly busy: boolean;
  readonly rejectReason: ChatRejectReason | null;
  /** 非「被拒」的流错误（模型侧失败另由运行详情给原因）。 */
  readonly failed: boolean;
  /** 连接彻底断了、不会自动重连（终止关闭码之外的情形）。 */
  readonly disconnected: boolean;
  readonly reconnect: () => void;
  /** 这条线程的键（会话 store）：各能力的旁路短期状态按它挂（如执行端的 `useExecutionTargetThreadState`）。 */
  readonly thread: object;
}

/**
 * 读一个 bot 的线程（ADR-0229 §1）。不建连接：连接由壳在 `<Suspense fallback={null}>` 里挂的 `<ThreadSync>` 负责，
 * 挂起期间这里照常返回副本 / 内存 store 的内容。
 */
export function useBotChat(session: BotOwnerSession, botId: string): BotChat {
  const store = useThreadStore(session, botId);
  const liveStore = threadLiveStoreFor(store);
  const thread = useStore(store, (state) => state.conversation);
  const connected = useStore(store, (state) => state.connected);
  const loadingOlder = useStore(store, (state) => state.loadingOlder);
  const live = useStore(liveStore, (state) => state.live);
  const controller = useStore(liveStore, (state) => state.controller);
  const outbox = useStore(store, (state) => state.conversation.outbox);
  // 队列里的乐观消息先占位（断线 / 杀进程后仍在），在途层同 id 覆盖它；Map 保插入序，按 id 去重
  const queued = new Map<string, UIMessage>();
  for (const entry of outbox) {
    const message = botOutgoingPayloadOf(entry)?.message;
    if (message !== undefined) queued.set(message.id, message);
  }
  for (const message of live.inflight) queued.set(message.id, message);
  const messages = threadViewOf(thread.messages, [...queued.values()], live);

  return {
    syncState: thread.syncState,
    messages,
    isEmpty: isEmptyConversation({
      syncState: thread.syncState,
      messageCount: messages.length,
      hasOlder: thread.hasOlder,
    }),
    hasOlder: thread.hasOlder,
    loadingOlder,
    // 游标已不在线程里（cursor_not_found）→ 包里已作废游标，这里换一代连接拿 reset（ADR-0229 §3）
    loadOlder: () =>
      void loadOlderConversation(store).then((outcome) => {
        if (outcome === "cursor_lost") controller?.reconnect();
      }),
    readBoundary: thread.readBoundary,
    readingAnchor: thread.readingAnchor,
    saveReadingAnchor: (anchor) => saveReadingAnchor(store, anchor),
    ready: controller !== null && connected,
    send: (text, attachments = [], skillMentions, replyTo) =>
      controller?.send(text, attachments, skillMentions, replyTo),
    react: (messageId, emoji) =>
      controller?.react(messageId, emoji) ?? Promise.resolve("unavailable"),
    edit: (messageId, text) => controller?.edit(messageId, text) ?? Promise.resolve("unavailable"),
    remove: (messageId) => controller?.remove(messageId) ?? Promise.resolve("unavailable"),
    stop: () => controller?.stop(),
    busy: live.busy,
    rejectReason: live.rejectReason,
    failed: live.failed,
    disconnected: live.disconnected,
    reconnect: () => controller?.reconnect(),
    thread: store,
  };
}
