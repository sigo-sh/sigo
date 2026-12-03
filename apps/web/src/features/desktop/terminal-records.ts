import { z } from "zod";

import type { DesktopWorkbench } from "./desktop-workbench.ts";

// 桌面的终端数据通道（ADR-0028，SIGO-289）：页面向主进程要一条，主进程按 Companion 由谁运行回复——托管时是一条直达
// Companion 的 MessagePort，未托管（命令行先起、开发模式）时是 Companion 的回环 WebSocket 地址。回复经 preload 以
// `{sigo: "terminal-records-link"}` 消息投到 window（contextBridge 传不了 MessagePort），页面再交给数据通道 worker。

/** 主进程回的一条数据通道（未带端口的部分；端口在消息的 ports 里）。 */
const linkMessageSchema = z.object({
  sigo: z.literal("terminal-records-link"),
  link: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("port") }),
    z.object({ kind: z.literal("websocket"), url: z.url({ protocol: /^ws$/ }) }),
    z.object({ kind: z.literal("unavailable") }),
  ]),
});

export type DesktopRecordLink =
  | { kind: "port"; port: MessagePort }
  | { kind: "websocket"; url: string }
  | { kind: "unavailable" };

/** 等回复的请求（先到先得：主进程按请求顺序回复）。 */
const waiting: ((link: DesktopRecordLink) => void)[] = [];
let listening = false;

function listen() {
  if (listening) return;
  listening = true;
  window.addEventListener("message", (event: MessageEvent) => {
    if (event.source !== window) return;
    const message = linkMessageSchema.safeParse(event.data);
    if (!message.success) return;
    const [port] = event.ports;
    const resolve = waiting.shift();
    const { link } = message.data;
    const offer: DesktopRecordLink =
      link.kind === "port"
        ? port
          ? { kind: "port", port }
          : { kind: "unavailable" }
        : link.kind === "websocket"
          ? { kind: "websocket", url: link.url }
          : { kind: "unavailable" };
    if (resolve) resolve(offer);
    // 没人在等（不该发生）：端口不留着。
    else if (offer.kind === "port") offer.port.close();
  });
}

/** 向主进程要一条数据通道；bridge 没有这项能力（旧桌面）时为 undefined。 */
export function requestDesktopRecordLink(
  desktop: DesktopWorkbench,
): Promise<DesktopRecordLink> | undefined {
  const records = desktop.terminalRecords;
  if (!records) return undefined;
  listen();
  return new Promise((resolve) => {
    waiting.push(resolve);
    records.connect();
  });
}
