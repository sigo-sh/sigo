import { requestThroughRelay } from "@sigo/relay/client";
import { z } from "zod";

import { ScreenLink, type ScreenConnection } from "./screen-channel-link.ts";

// 远程 Host 通道的 Worker（SIGO-189）：中继隧道的 WebSocket、端到端解密（WebCrypto：HPKE 握手 + AES-GCM 帧）、
// deflate 解压和记录解码都在这里，主线程只收解好的端口消息。一个 Worker 一条通道（一页一台电脑一条）。

const SCREEN_PATH = "/api/terminal/screen";
const UPDATE_PATH = "/api/terminal/screen/update";

/** 页面发来的第一条消息：怎么连、首个请求体（带持钥证明与通道 id）。 */
const openSchema = z.object({
  sigo: z.literal("screen-open"),
  channel: z.uuid(),
  body: z.string().max(4096),
  transport: z.discriminatedUnion("via", [
    z.object({ via: z.literal("local") }),
    z.object({
      via: z.literal("relay"),
      service: z.url(),
      environmentId: z.string().min(1),
      pin: z.string().min(1),
      credential: z.string().min(1),
      session: z.string().nullable(),
    }),
  ]),
});
type ScreenOpen = z.infer<typeof openSchema>;

/** Worker 全局里用到的成员（DOM 的 lib 没有 DedicatedWorkerGlobalScope）。 */
interface WorkerScope {
  postMessage(message: unknown, transfer: Transferable[]): void;
  addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
  close(): void;
}

// Worker 全局对象：DOM lib 没有它的类型，只描述用到的成员。
const scope = globalThis as unknown as WorkerScope;

async function* streamChunks(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

async function connect(open: ScreenOpen, signal: AbortSignal): Promise<ScreenConnection> {
  const { transport, body } = open;
  if (transport.via === "local") {
    const headers = { "Content-Type": "application/json" };
    const response = await fetch(SCREEN_PATH, { method: "POST", headers, body, signal });
    return {
      status: response.status,
      chunks: response.body ? streamChunks(response.body) : (async function* () {})(),
      async send(update) {
        const reply = await fetch(UPDATE_PATH, { method: "POST", headers, body: update, signal });
        if (!reply.ok) throw new Error(`Screen update failed (${reply.status}).`);
      },
      close: () => undefined,
    };
  }
  const response = await requestThroughRelay(
    {
      service: new URL(transport.service),
      environmentId: transport.environmentId,
      pin: transport.pin,
      credential: transport.credential,
      openSocket: (url, protocols) => new WebSocket(url, protocols),
    },
    { path: SCREEN_PATH, body, session: transport.session },
    signal,
  );
  return {
    status: response.head.status,
    session: response.head.session,
    chunks: response.body,
    send: (update) => response.send({ path: UPDATE_PATH, body: update }),
    close: () => response.close(),
  };
}

let link: ScreenLink | undefined;
const lifetime = new AbortController();

scope.addEventListener("message", ({ data }) => {
  if (link) {
    if (typeof data === "object" && data && "sigo" in data && data.sigo === "screen-close") {
      lifetime.abort();
      link.close();
    } else link.request(data);
    return;
  }
  const open = openSchema.safeParse(data);
  if (!open.success) return;
  link = new ScreenLink(open.data.channel, {
    versioned: open.data.transport.via === "relay",
    post: (message, transfer) => scope.postMessage(message, transfer ?? []),
  });
  void link.start(() => connect(open.data, lifetime.signal)).finally(() => lifetime.abort());
});
