import { terminalReferenceSchema, type TerminalReference } from "@sigo/terminals/contract";
import { z } from "zod";

import type { WorkbenchAccess, WorkbenchRequest } from "./workbench.ts";

const channelSchema = z.object({ channel: z.uuid() });
// 客户端每次打开都生成新订阅 ID，避免把已发出的旧帧认作新订阅的帧。
const subscriptionSchema = channelSchema.extend({ subscription: z.uuid() });
const updateSchema = z.discriminatedUnion("kind", [
  subscriptionSchema.extend({
    kind: z.literal("open"),
    reference: terminalReferenceSchema,
    // false：只送尺寸与控制事件，不送终端输出（画面由桌面终端 Host 直接取，SIGO-179）。
    output: z.boolean().default(true),
  }),
  subscriptionSchema.extend({ kind: z.literal("close") }),
]);

type OpenTerminal = (
  reference: TerminalReference,
  signal: AbortSignal,
  output: boolean,
) => Promise<Response>;
type SubscriptionFrame = { line: string } | { status: number };

const MAX_CHANNELS_PER_SESSION = 4;
const MAX_SUBSCRIPTIONS = 48;
const CHANNEL_BUFFER_BYTES = 64 * 1024;
// 与 Web 通道的读取上限一致，避免超长事件让客户端关闭整条通道。
const MAX_FRAME_LENGTH = 6 * 1024 * 1024 + 256;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** 一个 HTTP 响应承载多个查看流，避免占满浏览器同源连接。每条终端流各有一帧待转发。 */
class ObservationChannel {
  readonly #subscriptions = new Map<string, AbortController>();
  readonly #controller = new AbortController();
  readonly #body: ReadableStream<Uint8Array>;
  readonly #pending = new Set<() => void>();
  #sink!: ReadableStreamDefaultController<Uint8Array>;
  #canceled = false;

  constructor() {
    this.#body = new ReadableStream<Uint8Array>(
      {
        start: (sink) => {
          this.#sink = sink;
          sink.enqueue(encoder.encode("{}\n"));
        },
        pull: () => {
          for (const send of this.#pending) {
            if ((this.#sink.desiredSize ?? 0) <= 0) break;
            send();
          }
        },
        cancel: () => {
          this.#canceled = true;
          this.stop();
        },
      },
      new ByteLengthQueuingStrategy({ highWaterMark: CHANNEL_BUFFER_BYTES }),
    );
  }

  response(access: WorkbenchAccess, request: WorkbenchRequest, unregister: () => void) {
    const signal = this.#controller.signal;
    const unwatch = access.watch(this.#controller);
    const cancel = () => this.stop();
    request.signal?.addEventListener("abort", cancel, { once: true });
    const sessionCheck = setInterval(() => {
      if (!access.active()) this.stop();
    }, 1000);
    const cleanup = () => {
      request.signal?.removeEventListener("abort", cancel);
      unwatch();
      clearInterval(sessionCheck);
      unregister();
      for (const subscription of this.#subscriptions.values()) subscription.abort();
      this.#subscriptions.clear();
      // 读取方主动取消时，ReadableStream 已关闭。
      if (!this.#canceled)
        this.#sink.error(new DOMException("Observation channel closed", "AbortError"));
    };
    if (signal.aborted) cleanup();
    else signal.addEventListener("abort", cleanup, { once: true });
    if (request.signal?.aborted) this.stop();
    return new Response(this.#body, {
      headers: {
        "Content-Type": "application/x-ndjson",
        "Cache-Control": "no-store, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  }

  stop() {
    this.#controller.abort();
  }

  open(
    subscription: string,
    reference: TerminalReference,
    output: boolean,
    openTerminal: OpenTerminal,
  ) {
    if (this.#subscriptions.has(subscription)) return error(409, "subscription_exists");
    if (this.#subscriptions.size >= MAX_SUBSCRIPTIONS) return error(429, "subscription_limit");
    const controller = new AbortController();
    this.#subscriptions.set(subscription, controller);
    void this.#forward(subscription, reference, output, openTerminal, controller);
    return new Response(null, { status: 204 });
  }

  close(subscription: string) {
    this.#subscriptions.get(subscription)?.abort();
    this.#subscriptions.delete(subscription);
    return new Response(null, { status: 204 });
  }

  async #send(subscription: string, signal: AbortSignal, frame: SubscriptionFrame) {
    if (signal.aborted) return;
    const line = JSON.stringify({ subscription, ...frame });
    if (line.length > MAX_FRAME_LENGTH) throw new Error("Observation channel frame exceeds limit");
    if ((this.#sink.desiredSize ?? 0) > 0 && this.#pending.size === 0) {
      this.#sink.enqueue(encoder.encode(line + "\n"));
      return;
    }
    await new Promise<void>((resolve) => {
      const finish = () => {
        this.#pending.delete(send);
        signal.removeEventListener("abort", finish);
        resolve();
      };
      const send = () => {
        this.#sink.enqueue(encoder.encode(line + "\n"));
        finish();
      };
      this.#pending.add(send);
      signal.addEventListener("abort", finish, { once: true });
    });
  }

  async #forward(
    subscription: string,
    reference: TerminalReference,
    output: boolean,
    openTerminal: OpenTerminal,
    controller: AbortController,
  ) {
    const { signal } = controller;
    try {
      const response = await openTerminal(reference, signal, output);
      if (!response.ok || !response.body) {
        void response.body?.cancel().catch(() => undefined);
        await this.#send(subscription, signal, { status: response.ok ? 503 : response.status });
        return;
      }
      const reader = response.body.getReader();
      // 打断挂起的 read()，并在终端响应晚于取消到达时直接释放上游。
      const cancel = () => reader.cancel().catch(() => undefined);
      signal.addEventListener("abort", cancel, { once: true });
      try {
        while (!signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          // 单终端服务每次向 ReadableStream 放入一条完整的 NDJSON 事件。
          await this.#send(subscription, signal, { line: decoder.decode(value) });
        }
      } finally {
        signal.removeEventListener("abort", cancel);
        void cancel();
        reader.releaseLock();
      }
      await this.#send(subscription, signal, { status: 200 });
    } catch {
      // 单条终端流断开不影响通道里的其他终端。
      await this.#send(subscription, signal, { status: 503 });
    } finally {
      if (this.#subscriptions.get(subscription) === controller)
        this.#subscriptions.delete(subscription);
    }
  }
}

export class TerminalObservationChannels {
  readonly #sessions = new Map<string, Map<string, ObservationChannel>>();

  async handle(
    request: WorkbenchRequest,
    access: WorkbenchAccess,
    openTerminal: OpenTerminal,
  ): Promise<Response> {
    if (!access.active()) return error(401, "session_required");
    if (access.holder().kind !== "computer") return error(403, "owner_only");
    const raw = await request.json();
    if (!access.active()) return error(401, "session_required");
    const scope = access.controlScopeId;
    const channels = this.#sessions.get(scope) ?? new Map<string, ObservationChannel>();
    if (request.path === "/api/observe/channel") {
      const parsed = channelSchema.safeParse(raw);
      if (!parsed.success) return error(400, "invalid_request");
      const { channel } = parsed.data;
      if (channels.has(channel)) return error(409, "channel_exists");
      if (channels.size >= MAX_CHANNELS_PER_SESSION) return error(429, "channel_limit");
      const stream = new ObservationChannel();
      channels.set(channel, stream);
      this.#sessions.set(scope, channels);
      return stream.response(access, request, () => {
        channels.delete(channel);
        if (!channels.size) this.#sessions.delete(scope);
      });
    }
    const parsed = updateSchema.safeParse(raw);
    if (!parsed.success) return error(400, "invalid_request");
    const { channel, subscription } = parsed.data;
    const stream = channels.get(channel);
    if (!stream) return error(404, "channel_unavailable");
    if (parsed.data.kind === "close") return stream.close(subscription);
    return stream.open(subscription, parsed.data.reference, parsed.data.output, openTerminal);
  }
}

function error(status: number, code: string) {
  return Response.json({ error: code }, { status, headers: { "Cache-Control": "no-store" } });
}
