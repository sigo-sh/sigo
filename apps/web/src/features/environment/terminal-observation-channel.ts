import { readTerminalEvents, type TerminalReference } from "@sigo/terminals/contract";
import type { KyInstance } from "ky";
import { z } from "zod";

const frameSchema = z.union([
  z.object({ subscription: z.uuid(), line: z.string() }),
  z.object({ subscription: z.uuid(), status: z.int() }),
]);

// 单终端事件上限为 6 MiB，额外留出通道帧的标识和 JSON 包装。
const MAX_LINE_LENGTH = 6 * 1024 * 1024 + 256;
const MAX_SUBSCRIPTION_BUFFER = 2 * 1024 * 1024;

export class TerminalObservationError extends Error {
  readonly status: number;
  constructor(status: number) {
    super(`Terminal observation failed (${status}).`);
    this.status = status;
  }
}

async function* readLines(body: ReadableStream<Uint8Array<ArrayBuffer>>) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += value;
      let start = 0;
      for (let end = pending.indexOf("\n"); end !== -1; end = pending.indexOf("\n", start)) {
        if (end - start > MAX_LINE_LENGTH) throw new Error("Terminal channel frame exceeds limit.");
        yield pending.slice(start, end);
        start = end + 1;
      }
      pending = pending.slice(start);
      if (pending.length > MAX_LINE_LENGTH)
        throw new Error("Terminal channel frame exceeds limit.");
    }
    if (pending) throw new Error("Incomplete terminal channel frame.");
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function* readChunks(stream: ReadableStream<string>) {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

class ObservationChannel {
  readonly #id = crypto.randomUUID();
  readonly #controller = new AbortController();
  readonly #subscriptions = new Map<string, ReadableStreamDefaultController<string>>();
  readonly #api: KyInstance;
  readonly #opening: Promise<Response>;

  constructor(api: KyInstance) {
    this.#api = api;
    this.#opening = api.post("/api/observe/channel", {
      json: { channel: this.#id },
      signal: this.#controller.signal,
    });
    void this.#receive().then(
      () => this.#finish(),
      (error: unknown) => this.#finish(error),
    );
  }

  get closed() {
    return this.#controller.signal.aborted;
  }

  async *observe(reference: TerminalReference, signal: AbortSignal, output: boolean) {
    if (signal.aborted) return;
    const subscription = crypto.randomUUID();
    const channel = this.#id;
    const stream = new ReadableStream<string>(
      { start: (sink) => this.#subscriptions.set(subscription, sink) },
      {
        highWaterMark: MAX_SUBSCRIPTION_BUFFER,
        size: (chunk) => chunk.length,
      },
    );
    const cancel = () => {
      const sink = this.#subscriptions.get(subscription);
      if (sink) sink.error(signal.reason);
      this.#drop(subscription);
    };
    signal.addEventListener("abort", cancel, { once: true });
    let registered = false;
    try {
      await this.#opening;
      if (signal.aborted) return;
      try {
        await this.#api.post("/api/observe/channel/update", {
          json: { kind: "open", channel, subscription, reference, ...(!output && { output }) },
          signal: this.#controller.signal,
        });
      } catch (error: unknown) {
        // Companion 重启后旧 channel 标识已失效（404）或连接断开：立即废除旧通道，避免后续重连继续复用死通道。
        this.#finish(error);
        throw error;
      }
      registered = true;
      yield* readTerminalEvents(readChunks(stream));
    } finally {
      signal.removeEventListener("abort", cancel);
      this.#drop(subscription);
      if (registered && !this.closed) {
        // 通道断开也会清掉服务端订阅。关单条流失败时关掉通道，避免留下后台流。
        await this.#api
          .post("/api/observe/channel/update", {
            json: { kind: "close", channel, subscription },
            signal: this.#controller.signal,
          })
          .catch(() => this.#finish());
      }
    }
  }

  #drop(subscription: string) {
    this.#subscriptions.delete(subscription);
    if (this.#subscriptions.size === 0) this.#controller.abort();
  }

  #finish(error?: unknown) {
    for (const sink of this.#subscriptions.values())
      sink.error(error ?? new Error("Terminal channel closed."));
    this.#subscriptions.clear();
    this.#controller.abort();
  }

  async #receive() {
    const { body } = await this.#opening;
    if (!body) throw new Error("Missing terminal channel.");
    for await (const line of readLines(body)) {
      if (line === "{}") continue;
      const frame = frameSchema.parse(JSON.parse(line));
      const sink = this.#subscriptions.get(frame.subscription);
      if (!sink) continue;
      if ("status" in frame) {
        if (frame.status === 200) sink.close();
        else sink.error(new TerminalObservationError(frame.status));
        this.#subscriptions.delete(frame.subscription);
      } else if ((sink.desiredSize ?? 0) <= 0) {
        sink.error(new Error("Terminal subscription exceeded its buffer."));
        this.#subscriptions.delete(frame.subscription);
      } else sink.enqueue(frame.line);
    }
  }
}

const channels = new WeakMap<KyInstance, ObservationChannel>();

export function observeOnChannel(
  api: KyInstance,
  reference: TerminalReference,
  signal: AbortSignal,
  output = true,
) {
  let channel = channels.get(api);
  if (!channel || channel.closed) {
    channel = new ObservationChannel(api);
    channels.set(api, channel);
  }
  return channel.observe(reference, signal, output);
}
