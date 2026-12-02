import { createConnection, type Socket } from "node:net";

import {
  CoreIdentityChangedError,
  CoreRpcError,
  CoreSessionError,
  type CoreSessionErrorCode,
  type CoreSessionErrorStage,
} from "./errors.ts";
import {
  encodeFrame,
  encodeJsonRpcRequest,
  FRAME_KIND,
  HEADER_BYTES,
  MAX_MESSAGE_BYTES,
  parseHandshakeResult,
  parseJsonRpcMessage,
} from "./framing.ts";

export const DEFAULT_CONNECT_TIMEOUT_MS = 3_000;
export const DEFAULT_HANDSHAKE_TIMEOUT_MS = 3_000;
export const DEFAULT_RPC_TIMEOUT_MS = 3_000;

export interface CoreSessionNotification {
  readonly method: string;
  readonly params: unknown;
}

export type CoreSessionNotificationListener = (notification: CoreSessionNotification) => void;
export type CoreSessionCloseListener = (error: CoreSessionError) => void;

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
  /** 要求对端必须支持 framed 模式；默认协商（对端回复 `framed: true` 则用 framed，否则退回同连接 plain）。 */
  requireFramed?: boolean;
  /** 预留给事件订阅（`event` / `missed` / `heartbeat`）的服务端通知回调。 */
  onNotification?: CoreSessionNotificationListener;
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
  readonly method: string;
  readonly startedAt: number;
  readonly write: boolean;
  readonly timer: ReturnType<typeof setTimeout>;
  readonly signal: AbortSignal | undefined;
  readonly onAbort: (() => void) | undefined;
  readonly resolve: (value: unknown) => void;
  readonly reject: (error: Error) => void;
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
  readonly closed: Promise<CoreSessionError>;

  readonly #socket: Socket;
  readonly #defaultRpcTimeoutMs: number;
  readonly #pending = new Map<number, PendingRpc>();
  readonly #notificationListeners = new Set<CoreSessionNotificationListener>();
  readonly #closeListeners = new Set<CoreSessionCloseListener>();

  #state: "open" | "closed" = "open";
  #nextId = 2;
  #buffer: Buffer;
  #lastActivityAt: number;
  #resolveClosed!: (error: CoreSessionError) => void;

  private constructor(init: {
    path: string;
    socket: Socket;
    coreId: string;
    coreName: string | null;
    framed: boolean;
    remainder: Buffer;
    defaultRpcTimeoutMs: number;
    onNotification?: CoreSessionNotificationListener;
    onClose?: CoreSessionCloseListener;
  }) {
    this.path = init.path;
    this.#socket = init.socket;
    this.coreId = init.coreId;
    this.coreName = init.coreName;
    this.framed = init.framed;
    this.#buffer = init.remainder;
    this.#defaultRpcTimeoutMs = init.defaultRpcTimeoutMs;
    this.#lastActivityAt = Date.now();
    this.closed = new Promise<CoreSessionError>((resolve) => {
      this.#resolveClosed = resolve;
    });
    if (init.onNotification) this.#notificationListeners.add(init.onNotification);
    if (init.onClose) this.#closeListeners.add(init.onClose);

    this.#socket.on("data", this.#onData);
    this.#socket.once("error", this.#onSocketError);
    this.#socket.once("close", this.#onSocketClose);

    if (this.#buffer.length > 0) {
      this.#drainBuffer();
    }
  }

  get state(): "open" | "closed" {
    return this.#state;
  }

  get pendingCount(): number {
    return this.#pending.size;
  }

  get lastActivityAt(): number {
    return this.#lastActivityAt;
  }

  /** 建立长期会话：分阶段执行建连、hello 握手与身份核对，任一阶段失败返回类型化错误。 */
  static async connect(path: string, options: CoreRpcSessionOptions = {}): Promise<CoreRpcSession> {
    const connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
    const handshakeTimeoutMs = options.handshakeTimeoutMs ?? DEFAULT_HANDSHAKE_TIMEOUT_MS;
    const defaultRpcTimeoutMs = options.defaultRpcTimeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;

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
        throw new CoreIdentityChangedError();
      }
      return new CoreRpcSession({
        path,
        socket,
        coreId: identity.id,
        coreName: identity.name,
        framed: identity.framed,
        remainder,
        defaultRpcTimeoutMs,
        ...(options.onNotification && { onNotification: options.onNotification }),
        ...(options.onClose && { onClose: options.onClose }),
      });
    } catch (error) {
      socket.destroy();
      throw error;
    }
  }

  /** 在 `channel 0` 上发起一条 RPC，独立计时与取消。 */
  call(method: string, params: object = {}, options: CoreRpcCallOptions = {}): Promise<unknown> {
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
      const cleanup = () => {
        const entry = this.#pending.get(id);
        if (!entry) return undefined;
        this.#pending.delete(id);
        clearTimeout(entry.timer);
        if (entry.signal && entry.onAbort) {
          entry.signal.removeEventListener("abort", entry.onAbort);
        }
        return entry;
      };

      const timer = setTimeout(() => {
        const entry = cleanup();
        if (!entry) return;
        entry.reject(
          new CoreSessionError("rpc", "timeout", {
            method,
            durationMs: Date.now() - startedAt,
            outcomeUnknown: write,
          }),
        );
      }, timeoutMs);

      const onAbort = options.signal
        ? () => {
            const entry = cleanup();
            if (!entry) return;
            entry.reject(
              new CoreSessionError("rpc", "aborted", {
                method,
                durationMs: Date.now() - startedAt,
                outcomeUnknown: write,
                cause: options.signal?.reason,
              }),
            );
          }
        : undefined;

      if (options.signal && onAbort) {
        options.signal.addEventListener("abort", onAbort, { once: true });
      }

      this.#pending.set(id, {
        method,
        startedAt,
        write,
        timer,
        signal: options.signal,
        onAbort,
        resolve,
        reject,
      });

      const payload = Buffer.from(encodeJsonRpcRequest(id, method, params));
      const wire = this.framed
        ? encodeFrame(0, FRAME_KIND.DATA, payload)
        : Buffer.concat([payload, Buffer.from("\n")]);
      try {
        this.#socket.write(wire);
      } catch (error) {
        const entry = cleanup();
        entry?.reject(
          new CoreSessionError("stream", "closed", {
            method,
            durationMs: Date.now() - startedAt,
            outcomeUnknown: write,
            cause: error,
          }),
        );
      }
    });
  }

  /** 注册服务端通知监听器（`event` / `missed` / `heartbeat`）。 */
  addNotificationListener(listener: CoreSessionNotificationListener): () => void {
    this.#notificationListeners.add(listener);
    return () => {
      this.#notificationListeners.delete(listener);
    };
  }

  /** 注册关闭监听器。 */
  addCloseListener(listener: CoreSessionCloseListener): () => void {
    this.#closeListeners.add(listener);
    return () => {
      this.#closeListeners.delete(listener);
    };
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
          if (channel !== 0 || kind !== FRAME_KIND.DATA) {
            this.#terminate(
              "stream",
              "protocol_error",
              `Unexpected control frame on channel ${channel} kind ${kind}.`,
            );
            return;
          }
          this.#handlePayload(payload);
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
    this.#lastActivityAt = Date.now();
    const message = parseJsonRpcMessage(payload);
    if (message.kind === "notification") {
      const notification: CoreSessionNotification = {
        method: message.method,
        params: message.params,
      };
      for (const listener of this.#notificationListeners) {
        listener(notification);
      }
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
    entry.resolve(message.result);
  }

  #terminate(
    stage: CoreSessionErrorStage,
    code: CoreSessionErrorCode,
    message: string,
    cause?: unknown,
  ): void {
    if (this.#state === "closed") return;
    this.#state = "closed";
    this.#socket.off("data", this.#onData);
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

    for (const listener of this.#closeListeners) {
      listener(sessionError);
    }
    this.#closeListeners.clear();
    this.#notificationListeners.clear();
    this.#resolveClosed(sessionError);
  }
}

/** 独立主动探测：新开短连接仅做 `hello` 握手并核对身份，用于单次 RPC 超时后确认 core 是否真的挂死。 */
export async function probeCoreAlive(
  path: string,
  options: {
    expectedCoreId?: string;
    timeoutMs?: number;
    signal?: AbortSignal;
  } = {},
): Promise<{ coreId: string; coreName: string | null }> {
  const timeoutMs = options.timeoutMs ?? 2_000;
  const socket = await connectSocket(path, timeoutMs, options.signal);
  try {
    const { identity } = await performHandshake(socket, timeoutMs, false, options.signal);
    if (options.expectedCoreId && identity.id !== options.expectedCoreId) {
      throw new CoreIdentityChangedError();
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
