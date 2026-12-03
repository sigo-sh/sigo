import { createConnection, type Socket } from "node:net";

import {
  CoreIdentityChangedError,
  CoreRpcError,
  CoreSessionError,
  type CoreSessionErrorCode,
  type CoreSessionErrorStage,
  CoreProtocolError,
} from "./errors.ts";
import {
  encodeFrame,
  encodeJsonRpcRequest,
  FRAME_KIND,
  HEADER_BYTES,
  JsonLines,
  MAX_MESSAGE_BYTES,
  parseHandshakeResult,
  parseJsonRpcMessage,
} from "./framing.ts";

export const DEFAULT_CONNECT_TIMEOUT_MS = 3_000;
export const DEFAULT_HANDSHAKE_TIMEOUT_MS = 3_000;
export const DEFAULT_RPC_TIMEOUT_MS = 3_000;
/** 空闲心跳/主动探测默认预算（毫秒）：参考 core 15 秒心跳周期。 */
export const DEFAULT_IDLE_HEARTBEAT_MS = 15_000;
/** 独立主动探测默认超时（毫秒）。 */
export const DEFAULT_PROBE_TIMEOUT_MS = 2_000;
/** 单条控制会话默认最大在途并发 RPC 数，防止慢对端时无界堆积。 */
export const DEFAULT_MAX_IN_FLIGHT = 64;
/** 事件订阅未注册监听时的最大缓冲条数，溢出时安全关闭事件通道由上游重同步。 */
export const DEFAULT_MAX_BUFFERED_EVENTS = 1_024;

export interface CoreSessionCreditEvent {
  readonly channel: number;
  readonly bytes: number;
}

export type CoreSessionCreditListener = (event: CoreSessionCreditEvent) => void;

export type CoreHeartbeatTrigger = "idle" | "manual" | "wake";

export interface CoreHeartbeatEvent {
  readonly trigger: CoreHeartbeatTrigger;
  readonly generation: number;
  readonly outcome: "ok" | "failed" | "identity_changed";
  readonly durationMs: number;
  readonly code?: CoreSessionErrorCode;
}

export interface CoreSessionNotification {
  readonly method: string;
  readonly params: unknown;
  readonly generation: number;
  readonly channel?: number;
}

export type CoreEventNotification =
  | {
      readonly kind: "event";
      readonly seq: number;
      readonly type: string;
      readonly terminal: string;
      readonly data: unknown;
      readonly generation: number;
    }
  | {
      readonly kind: "missed";
      readonly seq: number;
      readonly terminals: unknown[];
      readonly generation: number;
    }
  | {
      readonly kind: "heartbeat";
      readonly generation: number;
    };

export interface CoreEventSubscribeOptions {
  /** 仅订阅指定共享文档（为空或省略时按 core 规则订阅全部终端与文档事件）。 */
  docs?: readonly string[];
  /** `events.subscribe` RPC 本身的超时（毫秒）。 */
  timeoutMs?: number;
  /** 中止本次订阅建立。 */
  signal?: AbortSignal;
  /** 事件通道空闲超时（毫秒）；超时仅关闭事件通道，不销毁底层控制会话。 */
  idleTimeoutMs?: number;
  /** 未注册 `onEvent` 前允许缓存的最大事件条数，默认 1024；超限时安全关闭事件订阅触发上游重同步。 */
  maxBufferedEvents?: number;
  /** 同步注册事件回调（确保与回复同包到达的首条事件不丢帧）。 */
  onEvent?: (notification: CoreEventNotification) => void;
  /** 事件通道关闭回调（包括服务端单独 CLOSE、空闲超时、主动 close 或底层会话关闭）。 */
  onClose?: (error: CoreSessionError) => void;
}

export interface CoreEventSubscription {
  readonly channel: number | null;
  readonly generation: number;
  readonly initial: {
    readonly seq: number;
    readonly terminals: unknown[];
  };
  readonly state: "open" | "closed";
  readonly closed: Promise<CoreSessionError>;
  onEvent(listener: (notification: CoreEventNotification) => void): () => void;
  onClose(listener: (error: CoreSessionError) => void): () => void;
  close(reason?: string): void;
}

export type CoreSessionNotificationListener = (notification: CoreSessionNotification) => void;
export type CoreSessionCloseListener = (error: CoreSessionError) => void;
export type CoreSessionHeartbeatListener = (event: CoreHeartbeatEvent) => void;

export interface CoreRpcSessionOptions {
  /** 中止建连与握手。 */
  signal?: AbortSignal;
  /** 建连超时（毫秒），默认 3000。 */
  connectTimeoutMs?: number;
  /** hello 握手超时（毫秒），默认 3000。 */
  handshakeTimeoutMs?: number;
  /** 单次 RPC 默认超时（毫秒），默认 3000。 */
  defaultRpcTimeoutMs?: number;
  /** 预期 core 永久身份；不一致时关闭连接并抛 `CoreIdentityChangedError`。 */
  expectedCoreId?: string;
  /** 会话代次，默认 1；用于拒绝旧代次消息与状态串扰。 */
  generation?: number;
  /** 持续无活动触发独立主动探测的时限（毫秒）；不设时不自动启定时器。 */
  idleHeartbeatMs?: number;
  /** 独立主动探测超时（毫秒），默认 2000。 */
  probeTimeoutMs?: number;
  /** 控制通道允许的最大在途并发 RPC 数，默认 64；超出后排队等待槽位与 socket drain。 */
  maxInFlight?: number;
  /** 要求对端必须支持 framed 模式；默认协商（对端回复 `framed: true` 则用 framed，否则退回同连接 plain）。 */
  requireFramed?: boolean;
  /** 预留给事件订阅（`event` / `missed` / `heartbeat`）的服务端通知回调。 */
  onNotification?: CoreSessionNotificationListener;
  /** 独立主动探测结果回调（用于结构化心跳诊断日志）。 */
  onHeartbeat?: CoreSessionHeartbeatListener;
  /** 协议层 `CREDIT` 背压授信回调。 */
  onCredit?: CoreSessionCreditListener;
  /** 会话关闭（对端断开、协议错误或主动 close）时触发。 */
  onClose?: CoreSessionCloseListener;
}

export interface CoreRpcCallOptions {
  /** 本次调用的独立超时（毫秒）；超时只清理本次调用，不关闭会话。 */
  timeoutMs?: number;
  /** 本次调用的取消信号；取消只清理本次调用，不关闭会话。 */
  signal?: AbortSignal;
  /** 是否为会产生副作用的写操作；发送后若底层连接关闭，错误将标出 `outcomeUnknown: true`。 */
  write?: boolean;
}

interface PendingRpc {
  readonly id: number;
  readonly method: string;
  readonly startedAt: number;
  readonly write: boolean;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly signal: AbortSignal | undefined;
  readonly onAbort: (() => void) | undefined;
  readonly onResultSync: ((result: unknown) => void) | undefined;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
}

interface QueuedRpc extends PendingRpc {
  readonly params: object;
}

function detachPendingRpc(entry: PendingRpc): void {
  clearTimeout(entry.timer);
  if (entry.signal && entry.onAbort) {
    entry.signal.removeEventListener("abort", entry.onAbort);
  }
}

interface ActiveEventChannel {
  channel: number | null;
  handleNotification(method: string, params: unknown): void;
  handlePayload(payload: Buffer): void;
  closeInternal(error: CoreSessionError, sendWireClose: boolean, discardBuffered?: boolean): void;
}

/**
 * 长期 framed RPC 会话：一条 Unix Socket 承载 `channel 0` 多路复用并发 RPC 与服务端通知。
 * - 每次 `call` 有独立时限与取消作用域，超时或取消只清理该调用，绝不销毁底层会话。
 * - 迟到或未知 `id` 的回复安全丢弃，不会串扰其他请求。
 * - 底层 socket 关闭或协议损坏时结束会话并拒绝所有在途请求。
 */
export class CoreRpcSession {
  readonly path: string;
  readonly coreId: string;
  readonly coreName: string | null;
  readonly framed: boolean;
  readonly generation: number;
  readonly closed: Promise<CoreSessionError>;

  readonly #socket: Socket;
  readonly #defaultRpcTimeoutMs: number;
  readonly #idleHeartbeatMs: number | undefined;
  readonly #probeTimeoutMs: number;
  readonly #maxInFlight: number;
  readonly #pending = new Map<number, PendingRpc>();
  readonly #writeQueue: QueuedRpc[] = [];
  readonly #eventChannels = new Map<number, ActiveEventChannel>();
  /** 本端已发 CLOSE、还没等到回显的事件通道：期间在途的帧丢弃，回显后通道号作废。 */
  readonly #closingChannels = new Set<number>();
  readonly #notificationListeners = new Set<CoreSessionNotificationListener>();
  readonly #heartbeatListeners = new Set<CoreSessionHeartbeatListener>();
  readonly #creditListeners = new Set<CoreSessionCreditListener>();
  readonly #closeListeners = new Set<CoreSessionCloseListener>();

  #state: "open" | "closed" = "open";
  #nextId = 2;
  #buffer: Buffer;
  #lastActivityAt: number;
  #paused = false;
  #waitingDrain = false;
  #idleTimer: ReturnType<typeof setTimeout> | undefined;
  #probing: Promise<{ coreId: string; coreName: string | null }> | undefined;
  #resolveClosed!: (error: CoreSessionError) => void;

  private constructor(init: {
    path: string;
    socket: Socket;
    coreId: string;
    coreName: string | null;
    framed: boolean;
    generation: number;
    remainder: Buffer;
    defaultRpcTimeoutMs: number;
    idleHeartbeatMs?: number;
    probeTimeoutMs: number;
    maxInFlight: number;
    onNotification?: CoreSessionNotificationListener;
    onHeartbeat?: CoreSessionHeartbeatListener;
    onCredit?: CoreSessionCreditListener;
    onClose?: CoreSessionCloseListener;
  }) {
    this.path = init.path;
    this.#socket = init.socket;
    this.coreId = init.coreId;
    this.coreName = init.coreName;
    this.framed = init.framed;
    this.generation = init.generation;
    this.#buffer = init.remainder;
    this.#defaultRpcTimeoutMs = init.defaultRpcTimeoutMs;
    this.#idleHeartbeatMs = init.idleHeartbeatMs;
    this.#probeTimeoutMs = init.probeTimeoutMs;
    this.#maxInFlight = init.maxInFlight;
    this.#lastActivityAt = Date.now();
    this.closed = new Promise<CoreSessionError>((resolve) => {
      this.#resolveClosed = resolve;
    });
    if (init.onNotification) this.#notificationListeners.add(init.onNotification);
    if (init.onHeartbeat) this.#heartbeatListeners.add(init.onHeartbeat);
    if (init.onCredit) this.#creditListeners.add(init.onCredit);
    if (init.onClose) this.#closeListeners.add(init.onClose);

    this.#socket.on("data", this.#onData);
    this.#socket.once("error", this.#onSocketError);
    this.#socket.once("close", this.#onSocketClose);

    if (this.#buffer.length > 0) {
      this.#drainBuffer();
    }
    this.#scheduleIdleProbe();
  }

  get state(): "open" | "closed" {
    return this.#state;
  }

  get paused(): boolean {
    return this.#paused;
  }

  get pendingCount(): number {
    return this.#pending.size;
  }

  get queuedCount(): number {
    return this.#writeQueue.length;
  }

  get lastActivityAt(): number {
    return this.#lastActivityAt;
  }

  /** 建立长期会话：分阶段执行建连、hello 握手与身份核对，任一阶段失败返回类型化错误。 */
  static async connect(path: string, options: CoreRpcSessionOptions = {}): Promise<CoreRpcSession> {
    const connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
    const handshakeTimeoutMs = options.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS;
    const defaultRpcTimeoutMs = options.defaultRpcTimeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;
    const probeTimeoutMs = options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
    const maxInFlight = Math.max(1, Math.floor(options.maxInFlight ?? DEFAULT_MAX_IN_FLIGHT));
    const generation = options.generation ?? 1;

    const socket = await connectSocket(path, connectTimeoutMs, options.signal);
    try {
      const { identity, remainder } = await performHandshake(
        socket,
        handshakeTimeoutMs,
        options.requireFramed ?? false,
        options.signal,
      );
      if (options.expectedCoreId && identity.id !== options.expectedCoreId) {
        socket.destroy();
        throw new CoreIdentityChangedError({
          expectedCoreId: options.expectedCoreId,
          actualCoreId: identity.id,
        });
      }
      return new CoreRpcSession({
        path,
        socket,
        coreId: identity.id,
        coreName: identity.name,
        framed: identity.framed,
        generation,
        remainder,
        defaultRpcTimeoutMs,
        ...(options.idleHeartbeatMs !== undefined && { idleHeartbeatMs: options.idleHeartbeatMs }),
        probeTimeoutMs,
        maxInFlight,
        ...(options.onNotification && { onNotification: options.onNotification }),
        ...(options.onHeartbeat && { onHeartbeat: options.onHeartbeat }),
        ...(options.onCredit && { onCredit: options.onCredit }),
        ...(options.onClose && { onClose: options.onClose }),
      });
    } catch (error) {
      socket.destroy();
      throw error;
    }
  }

  /** 在 `channel 0` 上发起一条 RPC，独立计时与取消。 */
  call(method: string, params: object = {}, options: CoreRpcCallOptions = {}): Promise<unknown> {
    return this.#callInternal(method, params, options);
  }

  /**
   * 在当前长期控制会话上建立逻辑 `events.subscribe` 订阅：
   * - framed 模式下 core 返回独立 `channel >= 1`，事件/missed/heartbeat 经该通道到达；
   * - 事件通道单独关闭或空闲超时不会销毁底层控制会话，调用方可在同一会话上直接重订阅。
   */
  async subscribeEvents(options: CoreEventSubscribeOptions = {}): Promise<CoreEventSubscription> {
    const params = options.docs?.length ? { docs: [...options.docs] } : {};
    const eventListeners = new Set<(notification: CoreEventNotification) => void>();
    const closeListeners = new Set<(error: CoreSessionError) => void>();
    const buffered: CoreEventNotification[] = [];
    if (options.onEvent) eventListeners.add(options.onEvent);
    if (options.onClose) closeListeners.add(options.onClose);

    let subState: "open" | "closed" = "open";
    let closedError: CoreSessionError | undefined;
    let resolveClosed!: (error: CoreSessionError) => void;
    const closed = new Promise<CoreSessionError>((resolve) => {
      resolveClosed = resolve;
    });
    let idleTimer: ReturnType<typeof setTimeout> | undefined;
    let initial: { seq: number; terminals: unknown[] } | undefined;
    let mapKey: number | undefined;

    const clearIdle = () => {
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = undefined;
      }
    };

    const armIdle = () => {
      clearIdle();
      if (subState !== "open" || !options.idleTimeoutMs || options.idleTimeoutMs <= 0) return;
      idleTimer = setTimeout(() => {
        idleTimer = undefined;
        active.closeInternal(
          new CoreSessionError("stream", "timeout", {
            method: "events.subscribe",
            message: "Core event subscription timed out waiting for events or heartbeat.",
          }),
          true,
        );
      }, options.idleTimeoutMs);
    };

    const maxBufferedEvents = Math.max(
      1,
      Math.floor(options.maxBufferedEvents ?? DEFAULT_MAX_BUFFERED_EVENTS),
    );
    const emitEvent = (notification: CoreEventNotification) => {
      if (subState !== "open") return;
      armIdle();
      if (eventListeners.size === 0) {
        if (buffered.length >= maxBufferedEvents) {
          active.closeInternal(
            new CoreSessionError("stream", "backpressure", {
              method: "events.subscribe",
              message: "Core event subscription buffer exceeded capacity.",
            }),
            true,
          );
          return;
        }
        buffered.push(notification);
        return;
      }
      for (const listener of eventListeners) listener(notification);
    };

    // 事件通道是按行的字节流（一帧多条、一条跨帧），按行切开再逐条解析（SIGO-296）。
    const lines = new JsonLines();
    const active: ActiveEventChannel = {
      channel: null,
      handleNotification: (method, rawParams) => {
        if (subState !== "open") return;
        try {
          const parsed = parseCoreEventNotification(method, rawParams, this.generation);
          emitEvent(parsed);
        } catch (error) {
          active.closeInternal(
            new CoreSessionError("stream", "protocol_error", {
              method: "events.subscribe",
              message:
                error instanceof Error ? error.message : "Invalid core event stream notification.",
              cause: error,
            }),
            true,
          );
        }
      },
      handlePayload: (payload) => {
        if (subState !== "open") return;
        try {
          for (const line of lines.push(payload)) {
            if (subState !== "open") return;
            const message = parseJsonRpcMessage(line);
            if (message.kind !== "notification") {
              throw new CoreProtocolError("Expected JSON-RPC notification on event channel.");
            }
            for (const listener of this.#notificationListeners) {
              listener({
                method: message.method,
                params: message.params,
                generation: this.generation,
                ...(active.channel !== null && { channel: active.channel }),
              });
            }
            active.handleNotification(message.method, message.params);
          }
        } catch (error) {
          active.closeInternal(
            new CoreSessionError("stream", "protocol_error", {
              method: "events.subscribe",
              message: error instanceof Error ? error.message : "Failed to decode core event.",
              cause: error,
            }),
            true,
          );
        }
      },
      closeInternal: (error, sendWireClose, discardBuffered = false) => {
        if (subState === "closed") return;
        subState = "closed";
        closedError = error;
        clearIdle();
        if (mapKey !== undefined && this.#eventChannels.get(mapKey) === active) {
          this.#eventChannels.delete(mapKey);
        }
        if (
          sendWireClose &&
          this.framed &&
          active.channel !== null &&
          active.channel > 0 &&
          this.#state === "open" &&
          !this.#socket.destroyed &&
          this.#socket.writable
        ) {
          try {
            this.#socket.write(encodeFrame(active.channel, FRAME_KIND.CLOSE, Buffer.alloc(0)));
            this.#closingChannels.add(active.channel);
          } catch {
            // 连接写失败由底层 socket 事件统一收口。
          }
        }
        for (const listener of closeListeners) listener(error);
        closeListeners.clear();
        eventListeners.clear();
        if (discardBuffered) {
          buffered.length = 0;
        }
        resolveClosed(error);
      },
    };

    const callOptions: CoreRpcCallOptions = {
      ...(options.timeoutMs !== undefined && { timeoutMs: options.timeoutMs }),
      ...(options.signal && { signal: options.signal }),
    };

    await this.#callInternal("events.subscribe", params, callOptions, (result) => {
      const parsed = parseSubscribeReply(result);
      initial = { seq: parsed.seq, terminals: parsed.terminals };
      active.channel = parsed.channel;
      mapKey = parsed.channel ?? 0;
      const previous = this.#eventChannels.get(mapKey);
      if (previous && previous !== active) {
        previous.closeInternal(
          new CoreSessionError("stream", "closed", {
            method: "events.subscribe",
            message: "Superseded by a newer event subscription.",
          }),
          false,
        );
      }
      this.#eventChannels.set(mapKey, active);
      armIdle();
    });

    if (!initial) {
      throw new CoreSessionError("rpc", "protocol_error", {
        method: "events.subscribe",
        message: "Missing initial events.subscribe snapshot.",
      });
    }

    const readyInitial = initial;
    return {
      channel: active.channel,
      generation: this.generation,
      initial: readyInitial,
      get state() {
        return subState;
      },
      closed,
      onEvent(listener) {
        if (subState === "closed") {
          // 同 chunk 到达 reply + 增量事件 + CLOSE 时，关闭前已缓存的事件仍需按序交由首个监听方处理。
          if (buffered.length > 0) {
            for (const queued of buffered.splice(0)) {
              listener(queued);
            }
          }
          return () => {};
        }
        eventListeners.add(listener);
        if (buffered.length > 0) {
          for (const queued of buffered.splice(0)) {
            if (!eventListeners.has(listener)) break;
            listener(queued);
          }
        }
        return () => {
          eventListeners.delete(listener);
        };
      },
      onClose(listener) {
        if (subState === "closed") {
          if (closedError) listener(closedError);
          return () => {};
        }
        closeListeners.add(listener);
        return () => {
          closeListeners.delete(listener);
        };
      },
      close(reason?: string) {
        active.closeInternal(
          new CoreSessionError("stream", "closed", {
            method: "events.subscribe",
            message: reason ?? "Core event subscription closed by caller.",
          }),
          true,
          true,
        );
      },
    };
  }

  #callInternal(
    method: string,
    params: object,
    options: CoreRpcCallOptions,
    onResultSync?: (result: unknown) => void,
  ): Promise<unknown> {
    if (this.#state !== "open" || this.#socket.destroyed || !this.#socket.writable) {
      return Promise.reject(
        new CoreSessionError("stream", "closed", {
          method,
          message: `Core session is closed before calling ${method}.`,
        }),
      );
    }
    if (options.signal?.aborted) {
      return Promise.reject(
        new CoreSessionError("rpc", "aborted", {
          method,
          cause: options.signal.reason,
        }),
      );
    }

    const id = this.#nextId++;
    const startedAt = Date.now();
    const timeoutMs = options.timeoutMs ?? this.#defaultRpcTimeoutMs;
    const write = options.write ?? false;

    return new Promise<unknown>((resolve, reject) => {
      const removeCall = (): { entry: PendingRpc; dispatched: boolean } | undefined => {
        const pendingEntry = this.#pending.get(id);
        if (pendingEntry) {
          this.#pending.delete(id);
          detachPendingRpc(pendingEntry);
          return { entry: pendingEntry, dispatched: true };
        }
        const queuedIndex = this.#writeQueue.findIndex((item) => item.id === id);
        if (queuedIndex >= 0) {
          const [queuedEntry] = this.#writeQueue.splice(queuedIndex, 1);
          if (queuedEntry) {
            detachPendingRpc(queuedEntry);
            return { entry: queuedEntry, dispatched: false };
          }
        }
        return undefined;
      };

      const timer = setTimeout(() => {
        const removed = removeCall();
        if (!removed) return;
        removed.entry.reject(
          new CoreSessionError("rpc", "timeout", {
            method,
            durationMs: Date.now() - startedAt,
            outcomeUnknown: removed.dispatched && write,
          }),
        );
        if (removed.dispatched) {
          this.#flushWriteQueue();
        }
        // 启用心跳监测的持久化会话遇到单次 RPC 超时且期间无其他会话活动时，后台触发一次独立主动探测：
        // 若期间同会话已有其他回复或探测立即通过，会话不断；若 core 已冻结则及时确认失联。
        if (
          removed.dispatched &&
          this.#state === "open" &&
          !this.#paused &&
          this.#idleHeartbeatMs !== undefined &&
          this.#lastActivityAt <= startedAt
        ) {
          void this.probeNow("manual").catch(() => undefined);
        }
      }, timeoutMs);

      const onAbort = options.signal
        ? () => {
            const removed = removeCall();
            if (!removed) return;
            removed.entry.reject(
              new CoreSessionError("rpc", "aborted", {
                method,
                durationMs: Date.now() - startedAt,
                outcomeUnknown: removed.dispatched && write,
                cause: options.signal?.reason,
              }),
            );
            if (removed.dispatched) {
              this.#flushWriteQueue();
            }
          }
        : undefined;

      if (options.signal && onAbort) {
        options.signal.addEventListener("abort", onAbort, { once: true });
      }

      const queued: QueuedRpc = {
        id,
        method,
        params,
        startedAt,
        write,
        timer,
        signal: options.signal,
        onAbort,
        onResultSync,
        resolve,
        reject,
      };

      if (this.#waitingDrain || this.#pending.size >= this.#maxInFlight) {
        this.#writeQueue.push(queued);
        return;
      }

      this.#dispatchRpc(queued);
    });
  }

  #dispatchRpc(queued: QueuedRpc): void {
    this.#pending.set(queued.id, queued);
    const payload = Buffer.from(encodeJsonRpcRequest(queued.id, queued.method, queued.params));
    const wire = this.framed
      ? encodeFrame(0, FRAME_KIND.DATA, payload)
      : Buffer.concat([payload, Buffer.from("\n")]);
    try {
      const ok = this.#socket.write(wire);
      if (!ok && !this.#waitingDrain && this.#state === "open") {
        this.#waitingDrain = true;
        this.#socket.once("drain", this.#onSocketDrain);
      }
    } catch (error) {
      const entry = this.#pending.get(queued.id);
      if (entry) {
        this.#pending.delete(queued.id);
        clearTimeout(entry.timer);
        if (entry.signal && entry.onAbort) {
          entry.signal.removeEventListener("abort", entry.onAbort);
        }
        entry.reject(
          new CoreSessionError("stream", "closed", {
            method: entry.method,
            durationMs: Date.now() - entry.startedAt,
            outcomeUnknown: entry.write,
            cause: error,
          }),
        );
      }
      this.#flushWriteQueue();
    }
  }

  #flushWriteQueue(): void {
    while (
      this.#state === "open" &&
      !this.#waitingDrain &&
      this.#pending.size < this.#maxInFlight &&
      this.#writeQueue.length > 0
    ) {
      const next = this.#writeQueue.shift();
      if (!next) break;
      this.#dispatchRpc(next);
    }
  }

  readonly #onSocketDrain = (): void => {
    this.#waitingDrain = false;
    this.#flushWriteQueue();
  };

  /** 注册协议层 `CREDIT` 授信监听器。 */
  addCreditListener(listener: CoreSessionCreditListener): () => void {
    this.#creditListeners.add(listener);
    return () => {
      this.#creditListeners.delete(listener);
    };
  }

  /** 注册服务端通知监听器（`event` / `missed` / `heartbeat`）。 */
  addNotificationListener(listener: CoreSessionNotificationListener): () => void {
    this.#notificationListeners.add(listener);
    return () => {
      this.#notificationListeners.delete(listener);
    };
  }

  /** 注册心跳探测事件监听器。 */
  addHeartbeatListener(listener: CoreSessionHeartbeatListener): () => void {
    this.#heartbeatListeners.add(listener);
    return () => {
      this.#heartbeatListeners.delete(listener);
    };
  }

  /** 注册关闭监听器。 */
  addCloseListener(listener: CoreSessionCloseListener): () => void {
    this.#closeListeners.add(listener);
    return () => {
      this.#closeListeners.delete(listener);
    };
  }

  /** 暂停空闲心跳监测（系统睡眠期间不计入无活动与连续失败）。 */
  pauseHeartbeat(): void {
    if (this.#state !== "open") return;
    this.#paused = true;
    this.#clearIdleTimer();
  }

  /**
   * 恢复空闲心跳监测（系统唤醒时调用）。
   * 默认立即执行一次独立主动复核，返回会话是否仍存活且身份未变化。
   */
  async resumeHeartbeat(options: { probe?: boolean; signal?: AbortSignal } = {}): Promise<boolean> {
    if (this.#state !== "open") return false;
    this.#paused = false;
    this.#lastActivityAt = Date.now();
    if (options.probe === false) {
      this.#scheduleIdleProbe();
      return true;
    }
    try {
      await this.probeNow("wake", options.signal);
      return this.#state === "open";
    } catch {
      // 探测失败已在 probeNow 内按对应阶段终结会话，这里统一返回 false。
      return false;
    }
  }

  /**
   * 执行一次独立主动探测：新建短连接做 `hello` 握手并核对永久身份。
   * 并发调用共享同一轮探测，避免同时发起多条探活连接。
   */
  probeNow(
    trigger: CoreHeartbeatTrigger = "manual",
    signal?: AbortSignal,
  ): Promise<{ coreId: string; coreName: string | null }> {
    if (this.#state !== "open") {
      return Promise.reject(
        new CoreSessionError("heartbeat", "closed", {
          message: "Core session is closed before probing.",
        }),
      );
    }
    if (this.#probing) return this.#probing;

    const startedAt = Date.now();
    const run = probeCoreAlive(this.path, {
      expectedCoreId: this.coreId,
      timeoutMs: this.#probeTimeoutMs,
      ...(signal && { signal }),
    })
      .then((result) => {
        const durationMs = Date.now() - startedAt;
        if (this.#state === "open") {
          this.#lastActivityAt = Date.now();
          this.#emitHeartbeat({
            trigger,
            generation: this.generation,
            outcome: "ok",
            durationMs,
          });
          this.#scheduleIdleProbe();
        }
        return result;
      })
      .catch((error: unknown) => {
        const durationMs = Date.now() - startedAt;
        if (signal?.aborted) throw error;
        if (error instanceof CoreIdentityChangedError) {
          this.#emitHeartbeat({
            trigger,
            generation: this.generation,
            outcome: "identity_changed",
            durationMs,
            code: "identity_changed",
          });
          this.#terminate("identity", "identity_changed", error.message, error);
          throw error;
        }
        const code: CoreSessionErrorCode =
          error instanceof CoreSessionError ? error.code : "timeout";
        this.#emitHeartbeat({
          trigger,
          generation: this.generation,
          outcome: "failed",
          durationMs,
          code,
        });
        this.#terminate(
          "heartbeat",
          code,
          error instanceof Error ? error.message : "Core active liveness probe failed.",
          error,
        );
        throw error;
      })
      .finally(() => {
        if (this.#probing === run) this.#probing = undefined;
      });

    this.#probing = run;
    return run;
  }

  /** 主动关闭会话（幂等）。 */
  close(reason?: string): void {
    this.#terminate("stream", "closed", reason ?? "Core session closed by caller.");
  }

  readonly #onData = (chunk: Buffer): void => {
    if (this.#state !== "open") return;
    this.#buffer = this.#buffer.length > 0 ? Buffer.concat([this.#buffer, chunk]) : chunk;
    this.#drainBuffer();
  };

  readonly #onSocketError = (error: Error): void => {
    this.#terminate("stream", "closed", error.message, error);
  };

  readonly #onSocketClose = (): void => {
    this.#terminate("stream", "closed", "Core socket closed.");
  };

  #drainBuffer(): void {
    try {
      if (this.framed) {
        while (this.#state === "open" && this.#buffer.length >= HEADER_BYTES) {
          const channel = this.#buffer.readUInt32LE(0);
          const kind = this.#buffer.readUInt8(4);
          const length = this.#buffer.readUInt32LE(5);
          if (length > MAX_MESSAGE_BYTES) {
            this.#terminate("stream", "protocol_error", "Core frame exceeds limit.");
            return;
          }
          if (this.#buffer.length < HEADER_BYTES + length) return;
          const payload = this.#buffer.subarray(HEADER_BYTES, HEADER_BYTES + length);
          this.#buffer = this.#buffer.subarray(HEADER_BYTES + length);
          if (channel === 0 && kind === FRAME_KIND.DATA) {
            this.#handlePayload(payload);
            continue;
          }
          if (channel === 0 && kind === FRAME_KIND.CREDIT) {
            if (payload.length !== 4) {
              this.#terminate("stream", "protocol_error", "Invalid CREDIT frame on channel 0.");
              return;
            }
            this.#lastActivityAt = Date.now();
            this.#scheduleIdleProbe();
            this.#emitCredit(0, payload.readUInt32LE(0));
            continue;
          }
          if (channel > 0) {
            const eventChannel = this.#eventChannels.get(channel);
            if (eventChannel) {
              this.#lastActivityAt = Date.now();
              this.#scheduleIdleProbe();
              if (kind === FRAME_KIND.DATA) {
                eventChannel.handlePayload(payload);
              } else if (kind === FRAME_KIND.CLOSE) {
                eventChannel.closeInternal(
                  new CoreSessionError("stream", "closed", {
                    method: "events.subscribe",
                    message: "Core closed event subscription channel.",
                  }),
                  false,
                );
              } else if (kind === FRAME_KIND.CREDIT) {
                if (payload.length !== 4) {
                  eventChannel.closeInternal(
                    new CoreSessionError("stream", "protocol_error", {
                      method: "events.subscribe",
                      message: `Invalid CREDIT frame length ${payload.length} on event channel ${channel}.`,
                    }),
                    true,
                  );
                } else {
                  this.#emitCredit(channel, payload.readUInt32LE(0));
                }
              } else {
                eventChannel.closeInternal(
                  new CoreSessionError("stream", "protocol_error", {
                    method: "events.subscribe",
                    message: `Unexpected frame kind ${kind} on event channel ${channel}.`,
                  }),
                  true,
                );
              }
              continue;
            }
            if (this.#closingChannels.has(channel)) {
              // 本端关掉的通道：core 收到 CLOSE 前已发出的帧照常到达，丢弃；等到回显 CLOSE 才作废通道号。
              if (kind === FRAME_KIND.CLOSE) this.#closingChannels.delete(channel);
              continue;
            }
            if (kind === FRAME_KIND.CLOSE || kind === FRAME_KIND.CREDIT) {
              // 主动退订发送 CLOSE 后收到的对端 CLOSE/CREDIT 回显：安全忽略，保持控制会话打开。
              continue;
            }
          }
          this.#terminate(
            "stream",
            "protocol_error",
            `Unexpected control frame on channel ${channel} kind ${kind}.`,
          );
          return;
        }
      } else {
        while (this.#state === "open" && this.#buffer.length > 0) {
          const newline = this.#buffer.indexOf(10);
          if (newline < 0) {
            if (this.#buffer.length > MAX_MESSAGE_BYTES) {
              this.#terminate("stream", "protocol_error", "Core line exceeds limit.");
            }
            return;
          }
          if (newline > MAX_MESSAGE_BYTES) {
            this.#terminate("stream", "protocol_error", "Core line exceeds limit.");
            return;
          }
          const line = this.#buffer.subarray(0, newline);
          this.#buffer = this.#buffer.subarray(newline + 1);
          this.#handlePayload(line);
        }
      }
    } catch (error) {
      this.#terminate(
        "stream",
        "protocol_error",
        error instanceof Error ? error.message : "Failed to decode core message.",
        error,
      );
    }
  }

  #handlePayload(payload: Buffer): void {
    if (this.#state !== "open") return;
    this.#lastActivityAt = Date.now();
    this.#scheduleIdleProbe();
    const message = parseJsonRpcMessage(payload);
    if (message.kind === "notification") {
      const notification: CoreSessionNotification = {
        method: message.method,
        params: message.params,
        generation: this.generation,
      };
      for (const listener of this.#notificationListeners) {
        listener(notification);
      }
      const channelZeroSub = this.#eventChannels.get(0);
      channelZeroSub?.handleNotification(message.method, message.params);
      return;
    }

    const entry = this.#pending.get(message.id);
    if (!entry) {
      // 超时/取消后的迟到回复或未知 id：安全丢弃，不中断会话也不串扰其他请求。
      return;
    }
    this.#pending.delete(message.id);
    clearTimeout(entry.timer);
    if (entry.signal && entry.onAbort) {
      entry.signal.removeEventListener("abort", entry.onAbort);
    }
    this.#flushWriteQueue();
    if (message.kind === "error") {
      entry.reject(
        new CoreRpcError(message.error.kind, {
          ...(message.error.rpcCode !== undefined && { rpcCode: message.error.rpcCode }),
          method: entry.method,
          message: message.error.message,
        }),
      );
      return;
    }
    if (entry.onResultSync) {
      try {
        entry.onResultSync(message.result);
      } catch (error) {
        entry.reject(
          error instanceof Error
            ? error
            : new CoreSessionError("rpc", "protocol_error", {
                method: entry.method,
                cause: error,
              }),
        );
        return;
      }
    }
    entry.resolve(message.result);
  }

  #clearIdleTimer(): void {
    if (this.#idleTimer) {
      clearTimeout(this.#idleTimer);
      this.#idleTimer = undefined;
    }
  }

  #scheduleIdleProbe(): void {
    this.#clearIdleTimer();
    if (
      this.#state !== "open" ||
      this.#paused ||
      this.#idleHeartbeatMs === undefined ||
      this.#idleHeartbeatMs <= 0
    ) {
      return;
    }
    this.#idleTimer = setTimeout(() => {
      this.#idleTimer = undefined;
      if (this.#state !== "open" || this.#paused) return;
      void this.probeNow("idle").catch(() => {
        // 探测失败时 probeNow 已按对应阶段关闭会话并通知监听方，不产生未处理拒绝。
      });
    }, this.#idleHeartbeatMs);
  }

  #emitHeartbeat(event: CoreHeartbeatEvent): void {
    for (const listener of this.#heartbeatListeners) {
      listener(event);
    }
  }

  #emitCredit(channel: number, bytes: number): void {
    const event: CoreSessionCreditEvent = { channel, bytes };
    for (const listener of this.#creditListeners) {
      listener(event);
    }
  }

  #terminate(
    stage: CoreSessionErrorStage,
    code: CoreSessionErrorCode,
    message: string,
    cause?: unknown,
  ): void {
    if (this.#state === "closed") return;
    this.#state = "closed";
    this.#waitingDrain = false;
    this.#clearIdleTimer();
    this.#socket.off("data", this.#onData);
    this.#socket.off("drain", this.#onSocketDrain);
    this.#socket.off("error", this.#onSocketError);
    this.#socket.off("close", this.#onSocketClose);
    if (!this.#socket.destroyed) this.#socket.destroy();

    const sessionError = new CoreSessionError(stage, code, {
      message,
      ...(cause !== undefined && { cause }),
    });

    for (const entry of this.#pending.values()) {
      clearTimeout(entry.timer);
      if (entry.signal && entry.onAbort) {
        entry.signal.removeEventListener("abort", entry.onAbort);
      }
      entry.reject(
        new CoreSessionError(stage, code, {
          method: entry.method,
          durationMs: Date.now() - entry.startedAt,
          outcomeUnknown: entry.write,
          message,
          ...(cause !== undefined && { cause }),
        }),
      );
    }
    this.#pending.clear();

    for (const entry of this.#writeQueue.splice(0)) {
      clearTimeout(entry.timer);
      if (entry.signal && entry.onAbort) {
        entry.signal.removeEventListener("abort", entry.onAbort);
      }
      entry.reject(
        new CoreSessionError(stage, code, {
          method: entry.method,
          durationMs: Date.now() - entry.startedAt,
          outcomeUnknown: false,
          message,
          ...(cause !== undefined && { cause }),
        }),
      );
    }

    for (const eventChannel of this.#eventChannels.values()) {
      eventChannel.closeInternal(sessionError, false);
    }
    this.#eventChannels.clear();

    for (const listener of this.#closeListeners) {
      listener(sessionError);
    }
    this.#closeListeners.clear();
    this.#notificationListeners.clear();
    this.#heartbeatListeners.clear();
    this.#creditListeners.clear();
    this.#resolveClosed(sessionError);
  }
}

/** 独立主动探测：新开短连接仅做 `hello` 握手并核对身份，用于空闲心跳超时、单次 RPC 慢或唤醒后的存活确认。 */
export async function probeCoreAlive(
  path: string,
  options: {
    expectedCoreId?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
  } = {},
): Promise<{ coreId: string; coreName: string | null }> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  const socket = await connectSocket(path, timeoutMs, options.signal);
  try {
    const { identity } = await performHandshake(socket, timeoutMs, false, options.signal);
    if (options.expectedCoreId && identity.id !== options.expectedCoreId) {
      throw new CoreIdentityChangedError({
        expectedCoreId: options.expectedCoreId,
        actualCoreId: identity.id,
      });
    }
    return { coreId: identity.id, coreName: identity.name };
  } finally {
    socket.destroy();
  }
}

function connectSocket(path: string, timeoutMs: number, signal?: AbortSignal): Promise<Socket> {
  if (signal?.aborted) {
    return Promise.reject(new CoreSessionError("connect", "aborted", { cause: signal.reason }));
  }
  const startedAt = Date.now();
  return new Promise<Socket>((resolve, reject) => {
    const socket = createConnection({ path });
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      socket.off("connect", onConnect);
      socket.off("error", onError);
      signal?.removeEventListener("abort", onAbort);
    };

    const fail = (code: CoreSessionErrorCode, message: string, cause?: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      socket.destroy();
      reject(
        new CoreSessionError("connect", code, {
          durationMs: Date.now() - startedAt,
          message,
          ...(cause !== undefined && { cause }),
        }),
      );
    };

    const onConnect = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(socket);
    };

    const onError = (error: Error) => {
      fail("connect_failed", error.message, error);
    };

    const onAbort = () => {
      fail("aborted", "Core connection aborted.", signal?.reason);
    };

    const timer = setTimeout(() => {
      fail("timeout", "Core connection timed out.");
    }, timeoutMs);

    socket.once("connect", onConnect);
    socket.once("error", onError);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function performHandshake(
  socket: Socket,
  timeoutMs: number,
  requireFramed: boolean,
  signal?: AbortSignal,
): Promise<{ identity: ReturnType<typeof parseHandshakeResult>; remainder: Buffer }> {
  if (signal?.aborted) {
    return Promise.reject(new CoreSessionError("handshake", "aborted", { cause: signal.reason }));
  }
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    let buffer: Buffer = Buffer.alloc(0);
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
      signal?.removeEventListener("abort", onAbort);
    };

    const fail = (code: CoreSessionErrorCode, message: string, cause?: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new CoreSessionError("handshake", code, {
          durationMs: Date.now() - startedAt,
          message,
          ...(cause !== undefined && { cause }),
        }),
      );
    };

    const onData = (chunk: Buffer) => {
      buffer = buffer.length > 0 ? Buffer.concat([buffer, chunk]) : chunk;
      const newline = buffer.indexOf(10);
      if (newline < 0) {
        if (buffer.length > MAX_MESSAGE_BYTES) {
          fail("protocol_error", "Core handshake line exceeds limit.");
        }
        return;
      }
      if (newline > MAX_MESSAGE_BYTES) {
        fail("protocol_error", "Core handshake line exceeds limit.");
        return;
      }
      const line = buffer.subarray(0, newline);
      const remainder = buffer.subarray(newline + 1);
      try {
        const message = parseJsonRpcMessage(line);
        if (message.kind !== "result" || message.id !== 1) {
          fail("handshake_failed", "Unexpected core handshake reply.");
          return;
        }
        const identity = parseHandshakeResult(message.result);
        if (requireFramed && !identity.framed) {
          fail("handshake_failed", "Core did not accept framed mode.");
          return;
        }
        settled = true;
        cleanup();
        resolve({ identity, remainder });
      } catch (error) {
        fail(
          "handshake_failed",
          error instanceof Error ? error.message : "Unsupported core handshake.",
          error,
        );
      }
    };

    const onError = (error: Error) => {
      fail("closed", error.message, error);
    };

    const onClose = () => {
      fail("closed", "Core socket closed during handshake.");
    };

    const onAbort = () => {
      fail("aborted", "Core handshake aborted.", signal?.reason);
    };

    const timer = setTimeout(() => {
      fail("timeout", "Core handshake timed out.");
    }, timeoutMs);

    socket.on("data", onData);
    socket.once("error", onError);
    socket.once("close", onClose);
    signal?.addEventListener("abort", onAbort, { once: true });

    try {
      socket.write(encodeJsonRpcRequest(1, "hello", { generation: 1, framed: true }) + "\n");
    } catch (error) {
      fail("closed", "Failed to write core handshake.", error);
    }
  });
}

function parseNonNegativeSeq(value: unknown): number {
  if (typeof value !== "object" || value === null || !("seq" in value)) {
    throw new CoreProtocolError("Missing core event sequence.");
  }
  const { seq } = value;
  if (typeof seq !== "number" || !Number.isSafeInteger(seq) || seq < 0) {
    throw new CoreProtocolError("Invalid core event sequence.");
  }
  return seq;
}

function parseSubscribeReply(value: unknown): {
  channel: number | null;
  seq: number;
  terminals: unknown[];
} {
  const seq = parseNonNegativeSeq(value);
  if (typeof value !== "object" || value === null || !("terminals" in value)) {
    throw new CoreProtocolError("Missing core event snapshot.");
  }
  if (!Array.isArray(value.terminals)) {
    throw new CoreProtocolError("Invalid core event snapshot terminals.");
  }
  let channel: number | null = null;
  if ("channel" in value && value.channel !== null && value.channel !== undefined) {
    if (
      typeof value.channel !== "number" ||
      !Number.isInteger(value.channel) ||
      value.channel < 1 ||
      value.channel > 0xffffffff
    ) {
      throw new CoreProtocolError("Invalid core event channel.");
    }
    channel = value.channel;
  }
  return { channel, seq, terminals: value.terminals };
}

function parseCoreEventNotification(
  method: string,
  params: unknown,
  generation: number,
): CoreEventNotification {
  if (method === "heartbeat") {
    return { kind: "heartbeat", generation };
  }
  if (method === "missed") {
    const seq = parseNonNegativeSeq(params);
    if (
      typeof params !== "object" ||
      params === null ||
      !("terminals" in params) ||
      !Array.isArray(params.terminals)
    ) {
      throw new CoreProtocolError("Invalid core missed snapshot.");
    }
    return { kind: "missed", seq, terminals: params.terminals, generation };
  }
  if (method === "event") {
    const seq = parseNonNegativeSeq(params);
    if (
      typeof params !== "object" ||
      params === null ||
      !("type" in params) ||
      typeof params.type !== "string"
    ) {
      throw new CoreProtocolError("Invalid core event notification.");
    }
    const terminal =
      "terminal" in params && typeof params.terminal === "string" ? params.terminal : "";
    return {
      kind: "event",
      seq,
      type: params.type,
      terminal,
      data: "data" in params ? params.data : undefined,
      generation,
    };
  }
  throw new CoreProtocolError(`Unknown core event notification: ${method}.`);
}
