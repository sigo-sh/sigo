import {
  MAX_REMOTE_INPUT_CHUNK,
  MAX_REMOTE_REQUESTS,
  RemoteRecordReader,
  type RemoteHostRequest,
} from "@sigo/terminal-host/client";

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
  /** 解压：默认浏览器的 `DecompressionStream("deflate-raw")`。 */
  decompress?: () => TransformStream<Uint8Array, Uint8Array>;
}

/** 端口协议里能经远程通道送出的请求；`input` 另行换成 base64 分段。 */
const REMOTE_KINDS = new Set([
  "subscribe",
  "unsubscribe",
  "ready",
  "pause",
  "resume",
  "history",
  "take",
  "resize",
  "focus",
  "release",
  "key",
  "mouse",
  // SIGO-192：选区手势与回看搜索（只读）。
  "select",
  "search",
  "cell",
]);

function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** 上行请求体上限（与 Companion 工作台、中继后续请求的 4 KiB 一致，留出余量）。 */
const MAX_UPDATE_BYTES = 4000;

export class ScreenLink {
  readonly #options: ScreenLinkOptions;
  readonly #channel: string;
  #connection: ScreenConnection | undefined;
  #received = 0;
  #queue: RemoteHostRequest[] = [];
  #flushing = false;
  #sending: Promise<void> = Promise.resolve();
  #closed = false;

  constructor(channel: string, options: ScreenLinkOptions) {
    this.#channel = channel;
    this.#options = options;
  }

  /** 连上之后开始转发；回复不是 200 时报失败（页面退回 Companion 的终端流）。 */
  async start(connect: () => Promise<ScreenConnection>): Promise<void> {
    let connection: ScreenConnection;
    try {
      connection = await connect();
    } catch {
      this.#options.post({ sigo: "screen-failed", status: 0 } satisfies ScreenLinkEvent);
      return;
    }
    if (connection.status !== 200) {
      connection.close();
      this.#options.post({
        sigo: "screen-failed",
        status: connection.status,
      } satisfies ScreenLinkEvent);
      return;
    }
    this.#connection = connection;
    this.#options.post({
      sigo: "screen-opened",
      ...(connection.session !== undefined && { session: connection.session }),
    } satisfies ScreenLinkEvent);
    this.#flush();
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
    if (
      message.kind === "input" &&
      "id" in message &&
      typeof message.id === "string" &&
      "seq" in message &&
      typeof message.seq === "number" &&
      "data" in message &&
      message.data instanceof ArrayBuffer
    ) {
      // 输入经 JSON 上行：base64，按段拆开，同一序号的前几段标 more（Companion 拼齐再写）。
      const bytes = new Uint8Array(message.data);
      for (
        let offset = 0;
        offset < bytes.length || offset === 0;
        offset += MAX_REMOTE_INPUT_CHUNK
      ) {
        const end = offset + MAX_REMOTE_INPUT_CHUNK;
        this.#queue.push({
          kind: "input",
          id: message.id,
          seq: message.seq,
          data: toBase64(bytes.subarray(offset, end)),
          ...(end < bytes.length && { more: true }),
        });
        if (end >= bytes.length) break;
      }
      this.#flush();
      return;
    }
    if (typeof message.kind !== "string" || !REMOTE_KINDS.has(message.kind)) return;
    // 端口请求由本页的 subscribeTerminal 生成，形状已对；Companion 仍按 schema 校验。
    const request = message as RemoteHostRequest;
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
    this.#connection?.close();
    this.#options.post({
      sigo: "screen-closed",
      ...(reason !== undefined && { reason }),
    } satisfies ScreenLinkEvent);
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
        const frame =
          typeof message === "object" && message && "frame" in message ? message.frame : undefined;
        this.#options.post(message, frame instanceof ArrayBuffer ? [frame] : undefined);
      }
    }
    await feeding;
  }

  /** 同一轮的请求合成一次上行；上行按序串行（中继隧道的计数器要求按序）。 */
  #flush() {
    if (this.#flushing || !this.#connection) return;
    this.#flushing = true;
    queueMicrotask(() => {
      this.#flushing = false;
      const connection = this.#connection;
      if (!connection || this.#closed) return;
      while (this.#queue.length) {
        // 一次上行受 4 KiB 请求体与条数上限约束：按字节攒批（单条至多一段 2 KiB 输入，总能放下）。
        const messages: RemoteHostRequest[] = [];
        let body = "";
        while (this.#queue.length && messages.length < MAX_REMOTE_REQUESTS) {
          const next = this.#queue[0];
          if (!next) break;
          const candidate = JSON.stringify({
            channel: this.#channel,
            messages: [...messages, next],
          });
          if (messages.length && new TextEncoder().encode(candidate).length > MAX_UPDATE_BYTES)
            break;
          messages.push(next);
          body = candidate;
          this.#queue.shift();
        }
        this.#sending = this.#sending.then(() => connection.send(body));
        this.#sending.catch((error: unknown) =>
          this.close(`上行失败：${error instanceof Error ? error.message : String(error)}`),
        );
      }
    });
  }
}
