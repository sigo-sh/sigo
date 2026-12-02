import {
  MAX_REMOTE_INPUT_CHUNK,
  MAX_REMOTE_REQUESTS,
  RemoteRecordReader,
  remoteHostRequestSchema,
  screenGreetingSchema,
  type RemoteHostRequest,
} from "@sigo/terminal-host/client";
import {
  TERMINAL_HOST_PROTOCOL,
  terminalHostGreetingSchema,
  terminalHostRequestSchema,
} from "@sigo/terminal-host/contract";

// 远程 Host 通道在 Worker 里的那一半（SIGO-189）：连上 Companion 的 `/api/terminal/screen`（中继隧道或本机回环），
// 解压下行流、按记录还原端口消息交给页面；页面的端口请求攒成批经上行送回（中继上是同一条隧道里的后续请求）。
// 页面的 `ready` 带上累计收到的压缩字节，Companion 据此控制在途字节（RemotePacer）。
// 解密（WebCrypto）、解压、解记录都在 Worker 里，主线程只收已解好的端口消息，帧以转移方式交出。

/** 连接的一头：首个请求的回复，加上发上行请求的办法。 */
export interface ScreenConnection {
  readonly status: number;
  /** 中继回复头里下发的访问会话（本机回环没有）。 */
  readonly session?: string | null | undefined;
  /** 下行的压缩字节，按到达顺序。 */
  readonly chunks: AsyncIterable<Uint8Array>;
  /** 发一次上行（请求体是 `RemoteScreenUpdate` 的 JSON）；失败即通道失效。 */
  send(body: string): Promise<void>;
  close(): void;
}

/** Worker → 页面的通道事件；端口消息（帧、end 等）原样转出，不带这个标记。 */
export type ScreenLinkEvent =
  | { readonly sigo: "screen-opened"; readonly session?: string | null }
  | { readonly sigo: "screen-failed"; readonly status: number }
  | { readonly sigo: "screen-closed"; readonly reason?: string };

export interface ScreenLinkOptions {
  /** 发给页面：通道事件或端口消息；`transfer` 是要转移的帧缓冲。 */
  post(message: unknown, transfer?: Transferable[]): void;
  versioned?: boolean;
  /** 解压：默认浏览器的 `DecompressionStream("deflate-raw")`。 */
  decompress?: () => TransformStream<Uint8Array, Uint8Array>;
}

function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** 上行请求体上限（与 Companion 工作台、中继后续请求的 4 KiB 一致，留出余量）。 */
const MAX_UPDATE_BYTES = 4000;
const updateEncoder = new TextEncoder();

export class ScreenLink {
  readonly #options: ScreenLinkOptions;
  readonly #channel: string;
  #connection: ScreenConnection | undefined;
  #received = 0;
  #queue: RemoteHostRequest[] = [];
  #flushing = false;
  #closed = false;
  #opened = false;
  readonly #attempts = new Map<string, number>();
  #screenGreetingAccepted = false;

  constructor(channel: string, options: ScreenLinkOptions) {
    this.#channel = channel;
    this.#options = options;
  }

  /** 连上之后开始转发；回复不是 200 时报失败（页面报「终端 Host 不可用」）。 */
  async start(connect: () => Promise<ScreenConnection>): Promise<void> {
    let connection: ScreenConnection;
    try {
      connection = await connect();
    } catch {
      this.#fail(0);
      return;
    }
    this.#connection = connection;
    if (connection.status !== 200) {
      this.#fail(connection.status);
      return;
    }
    try {
      await this.#pump(connection);
      this.close("下行流结束");
    } catch (error) {
      // 流断开或坏记录：按通道结束处理，原因带给页面记日志。
      this.close(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
    }
  }

  /** 页面的一条端口请求。 */
  request(message: unknown): void {
    if (this.#closed || typeof message !== "object" || !message || !("kind" in message)) return;
    const id = "id" in message && typeof message.id === "string" ? message.id : "";
    const requestId = this.#attempts.get(id);
    if (message.kind === "input" || message.kind === "guarded-paste") {
      const parsed = terminalHostRequestSchema.safeParse(message);
      if (!parsed.success || (parsed.data.kind !== "input" && parsed.data.kind !== "guarded-paste"))
        return;
      const { data, ...request } = parsed.data;
      if (this.#options.versioned && requestId === undefined) {
        this.#options.post({ kind: "unsent", id: request.id, seq: request.seq });
        return;
      }
      // 输入经 JSON 上行：base64，按段拆开，同一序号的前几段标 more（Companion 拼齐再写）。
      const bytes = new Uint8Array(data);
      for (
        let offset = 0;
        offset < bytes.length || offset === 0;
        offset += MAX_REMOTE_INPUT_CHUNK
      ) {
        const end = offset + MAX_REMOTE_INPUT_CHUNK;
        this.#queue.push({
          ...request,
          data: toBase64(bytes.subarray(offset, end)),
          ...(requestId !== undefined && { requestId, part: offset / MAX_REMOTE_INPUT_CHUNK }),
          ...(end < bytes.length && { more: true }),
        });
        if (end >= bytes.length) break;
      }
      this.#flush();
      return;
    }
    // 页面经 postMessage 送来的是外部输入：按远程协议的 schema 收窄，形状不对或不能经远程通道送的丢弃
    // （Companion 那头照样再校验一次）。`input` 在上面另行换成 base64 分段。
    const parsed = remoteHostRequestSchema.safeParse(message);
    if (!parsed.success) return;
    let request = parsed.data;
    if (this.#options.versioned) {
      switch (request.kind) {
        case "take":
          if (!request.screen || request.requestId === undefined) return;
          if (requestId !== undefined) this.#discardAttempt(id, requestId);
          this.#attempts.set(id, request.requestId);
          break;
        case "key":
        case "mouse":
        case "focus":
        case "resize":
        case "release":
          if (requestId === undefined) {
            this.#discard(request);
            return;
          }
          request = { ...request, requestId };
          if (request.kind === "release") {
            this.#discardAttempt(id, requestId);
            this.#attempts.delete(id);
          }
          break;
        case "pause":
          if (requestId !== undefined) this.#discardAttempt(id, requestId);
          break;
        case "unsubscribe":
          if (requestId !== undefined) this.#discardAttempt(id, requestId);
          this.#attempts.delete(id);
          break;
      }
    }
    if (
      !this.#options.versioned &&
      (request.kind === "release" || request.kind === "unsubscribe" || request.kind === "take")
    ) {
      this.#queue = this.#queue.filter((pending) => pending.id !== id || pending.kind !== "resize");
    }
    if (
      request.kind === "search" &&
      updateEncoder.encode(this.#encodeUpdate([request])).length > MAX_UPDATE_BYTES
    ) {
      this.#rejectSearch(request);
      return;
    }
    if (request.kind === "search" || request.kind === "unsubscribe") {
      this.#queue = this.#queue.filter((pending) => {
        if (pending.kind !== "search" || pending.id !== request.id) return true;
        if (request.kind === "search") this.#rejectSearch(pending);
        return false;
      });
    }
    if (request.kind === "resize") {
      // 相邻窗格和画面流量回执可以穿插；同一订阅的输入、焦点和接管仍按原顺序处理。
      const index = this.#queue.findLastIndex(
        (pending) => pending.id === request.id && pending.kind !== "ready",
      );
      const previous = this.#queue[index];
      if (previous?.kind === "resize" && previous.requestId === request.requestId)
        this.#queue.splice(index, 1);
    }
    this.#queue.push(
      request.kind === "ready"
        ? { kind: "ready", id: request.id, received: this.#received }
        : request,
    );
    this.#flush();
  }

  close(reason?: string): void {
    if (this.#closed) return;
    this.#closed = true;
    if (this.#options.versioned) {
      for (const request of this.#queue) this.#discard(request);
    }
    this.#queue = [];
    this.#attempts.clear();
    this.#connection?.close();
    this.#options.post({
      sigo: "screen-closed",
      ...(reason !== undefined && { reason }),
    } satisfies ScreenLinkEvent);
  }

  #fail(status: number): void {
    if (this.#closed) return;
    this.#closed = true;
    if (this.#options.versioned) {
      for (const request of this.#queue) this.#discard(request);
    }
    this.#queue = [];
    this.#attempts.clear();
    this.#connection?.close();
    this.#options.post({ sigo: "screen-failed", status } satisfies ScreenLinkEvent);
  }

  #acceptGreeting(message: unknown, session: ScreenConnection["session"]): boolean {
    const greeting = terminalHostGreetingSchema.safeParse(message);
    if (!greeting.success) {
      const incompatible =
        typeof message === "object" &&
        message !== null &&
        "kind" in message &&
        message.kind === "hello" &&
        "protocol" in message &&
        message.protocol !== TERMINAL_HOST_PROTOCOL;
      this.#fail(incompatible ? 426 : 502);
      return false;
    }
    if (greeting.data.kind === "unavailable") {
      this.#fail(503);
      return false;
    }
    this.#opened = true;
    this.#options.post({
      sigo: "screen-opened",
      ...(session !== undefined && { session }),
    } satisfies ScreenLinkEvent);
    this.#flush();
    return true;
  }

  async #pump(connection: ScreenConnection) {
    const decompress =
      this.#options.decompress?.() ??
      (new DecompressionStream("deflate-raw") as unknown as TransformStream<
        Uint8Array,
        Uint8Array
      >);
    const writer = decompress.writable.getWriter();
    const reader = decompress.readable.getReader();
    const records = new RemoteRecordReader();
    const feeding = (async () => {
      for await (const chunk of connection.chunks) {
        if (this.#closed) break;
        this.#received += chunk.length;
        await writer.write(chunk);
      }
      await writer.close().catch(() => undefined);
    })();
    feeding.catch(() => reader.cancel().catch(() => undefined));
    for (;;) {
      const { value, done } = await reader.read();
      if (done || this.#closed) break;
      for (const message of records.push(value)) {
        if (!this.#opened) {
          if (this.#options.versioned && !this.#screenGreetingAccepted) {
            if (!screenGreetingSchema.safeParse(message).success) {
              this.#fail(426);
              void reader.cancel().catch(() => undefined);
              return;
            }
            this.#screenGreetingAccepted = true;
            continue;
          }
          if (!this.#acceptGreeting(message, connection.session)) {
            void reader.cancel().catch(() => undefined);
            return;
          }
          continue;
        }
        const frame =
          typeof message === "object" && message && "frame" in message ? message.frame : undefined;
        this.#options.post(message, frame instanceof ArrayBuffer ? [frame] : undefined);
      }
    }
    await feeding;
  }

  #discard(request: RemoteHostRequest) {
    if (
      request.kind !== "input" &&
      request.kind !== "guarded-paste" &&
      request.kind !== "key" &&
      request.kind !== "mouse"
    )
      return;
    if ((request.kind === "input" || request.kind === "guarded-paste") && request.part !== 0)
      return;
    this.#options.post({
      kind: "unsent",
      id: request.id,
      seq: request.seq,
      ...(request.requestId !== undefined && { requestId: request.requestId }),
    });
  }

  #discardAttempt(id: string, requestId: number) {
    this.#queue = this.#queue.filter((request) => {
      if (request.id !== id || request.requestId !== requestId) return true;
      // 按下可能已发送。让原租约收到松键，再处理后续暂停、放开或切代次。
      if (request.kind === "key" && request.event.action === "release") return true;
      this.#discard(request);
      return false;
    });
  }

  #rejectSearch({ id, seq }: Extract<RemoteHostRequest, { kind: "search" }>): void {
    this.#options.post({ kind: "matches", id, seq, status: "error", total: 0, matches: [] });
  }

  #encodeUpdate(messages: readonly RemoteHostRequest[]): string {
    return JSON.stringify({ channel: this.#channel, messages });
  }

  /** 按序串行上行。上一批仍在传输时，后续请求留在可合并的队列。 */
  #flush() {
    const connection = this.#connection;
    if (this.#flushing || !connection || !this.#opened || this.#closed) return;
    this.#flushing = true;
    queueMicrotask(() => void this.#sendQueued(connection));
  }

  async #sendQueued(connection: ScreenConnection) {
    try {
      while (!this.#closed && this.#queue.length) {
        await connection.send(this.#nextUpdate());
      }
    } catch (error) {
      this.close(`上行失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      this.#flushing = false;
    }
  }

  #nextUpdate(): string {
    const messages: RemoteHostRequest[] = [];
    let body = "";
    while (messages.length < MAX_REMOTE_REQUESTS) {
      const next = this.#queue[0];
      if (!next) break;
      const candidate = this.#encodeUpdate([...messages, next]);
      if (messages.length && updateEncoder.encode(candidate).length > MAX_UPDATE_BYTES) break;
      messages.push(next);
      body = candidate;
      this.#queue.shift();
    }
    return body;
  }
}
