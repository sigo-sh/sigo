import { recordPortUpstreamSchema, type ChannelEndReason } from "@sigo/terminals/contract";

// 托管 Companion 一侧的数据通道端口（ADR-0028，SIGO-289）：主进程把 MessagePort 的一头交给托管 Companion，
// 另一头经 preload 交给页面的数据通道 worker；终端字节只在这两头之间走，主进程不经手。
// 这里把 Electron 的 MessagePortMain 适配成数据通道的传输（`RecordTransport`）。端口没有发送缓冲可查，
// 待写字节按「已发 − 客户端已确认」算，背压语义与 WebSocket 相同。不依赖 Electron，单测用替身端口。

/**
 * 数据通道要的传输（与 Companion 的 `RecordTransport` 同形；桌面主进程不依赖 Companion 包，只有托管进程入口
 * `companion-process.ts` 把两者接上）。
 */
export interface RecordTransport {
  /** 发出一段记录字节，返回此刻待写的字节数。 */
  send(bytes: Uint8Array): number;
  /** 待写字节排空（或连接已断）时 resolve。 */
  drained(): Promise<void>;
  /** 结束连接（`end` 记录已发出）；只调用一次。 */
  close(reason: ChannelEndReason): void;
}

/** 打开的数据通道（与 Companion 的 `OpenChannel` 同形）。 */
export interface OpenChannel {
  receive(bytes: Uint8Array): void;
  close(): void;
}

/** Electron `MessagePortMain` 用到的部分。 */
export interface RecordPortEnd {
  postMessage(message: unknown): void;
  on(event: "message", listener: (event: { data: unknown }) => void): void;
  on(event: "close", listener: () => void): void;
  start(): void;
  close(): void;
}

/**
 * 在端口上打开一条数据通道：`open` 返回 undefined（不是本机主人会话、Companion 正在停止）时关掉端口，返回 false。
 * 之后任一端结束都会关掉另一端：客户端关端口 → 数据通道结束；数据通道结束（已发 `end`）→ 关端口。
 * 不合格的消息或超过已发字节的确认按协议错误处理：结束通道、关端口，后续消息不再处理。
 */
export function serveRecordPort(
  port: RecordPortEnd,
  open: (transport: RecordTransport) => OpenChannel | undefined,
): boolean {
  let pending = 0;
  let closed = false;
  const waiting = new Set<() => void>();
  function release() {
    for (const resolve of waiting) resolve();
    waiting.clear();
  }
  function finish() {
    if (closed) return false;
    closed = true;
    release();
    port.close();
    return true;
  }
  const channel = open({
    send(bytes) {
      if (closed) return pending;
      port.postMessage(bytes);
      pending += bytes.byteLength;
      return pending;
    },
    drained() {
      if (closed || pending === 0) return Promise.resolve();
      return new Promise((resolve) => waiting.add(resolve));
    },
    close: () => void finish(),
  });
  if (!channel) {
    finish();
    return false;
  }
  port.on("message", ({ data }) => {
    if (closed) return;
    const message = recordPortUpstreamSchema.safeParse(data);
    if (!message.success || (!(message.data instanceof Uint8Array) && message.data.ack > pending)) {
      if (finish()) channel.close();
      return;
    }
    if (message.data instanceof Uint8Array) {
      channel.receive(message.data);
      return;
    }
    pending -= message.data.ack;
    if (pending === 0) release();
  });
  port.on("close", () => {
    if (finish()) channel.close();
  });
  port.start();
  return true;
}
