import { TERMINAL_RECORDS_PATH } from "@sigo/terminals/contract";
import { MessageChannelMain, type MessagePortMain, type Session, type WebContents } from "electron";

import type { OwnerSession } from "./companion-client.ts";
import { recordsHandshakeHeaders } from "./records-handshake.ts";

// 终端数据通道的接线（ADR-0028，SIGO-289）：主进程只负责让页面的数据通道 worker 连上这台电脑唯一的 Companion
// （ADR-0014），终端字节不经主进程。
//
// - 桌面托管着 Companion：新建一对 MessagePort，一头连同窗口本机主人会话的 cookie 交给托管 Companion，
//   一头经 preload 交给页面（再转给 worker）。
// - 没托管（命令行先起的 Companion、开发模式）：告诉页面 Companion 的回环 WebSocket 地址，worker 同浏览器一样直连；
//   本机主人 cookie 不给页面，由这里在握手时补上（见 `records-handshake.ts`）。

export const terminalRecordsChannels = {
  /** 渲染端 → 主进程：要一条数据通道（worker 开通道或断线重连时）。 */
  connect: "terminal-records-connect",
  /** 主进程 → preload：回一条数据通道，带端口（`port`）或回环地址（`websocket`），连不上时 `unavailable`。 */
  link: "terminal-records-link",
} as const;

export type RecordLinkOffer =
  | { kind: "port" }
  | { kind: "websocket"; url: string }
  | { kind: "unavailable" };

/** 协议只服务的那个工作台窗口与它的本机主人会话。 */
export interface RecordsWindow {
  readonly contents: WebContents;
  readonly owner: OwnerSession;
  readonly lifetime: AbortSignal;
}

export interface TerminalRecordsOptions {
  /** 把端口交给托管 Companion；没在托管时返回 false。 */
  openHosted(port: MessagePortMain, cookie: string): boolean;
  /** 当前工作台窗口；没有时 undefined。 */
  window(): RecordsWindow | undefined;
}

/** 回环握手的 URL 过滤：只看发往 127.0.0.1 的 WebSocket，余下由 `recordsHandshakeHeaders` 逐条核对。 */
const LOOPBACK_SOCKETS = ["ws://127.0.0.1:*/*"];
/** 等本机主人会话（Companion 在服务、cookie 兑换）最多这么久。 */
const OWNER_TIMEOUT_MS = 20_000;

export class TerminalRecords {
  readonly #options: TerminalRecordsOptions;

  constructor(options: TerminalRecordsOptions) {
    this.#options = options;
  }

  /** 工作台会话里的回环握手：发往当前 Companion 数据通道、出自当前窗口的补上 cookie，其余一律取消。 */
  install(session: Session): void {
    session.webRequest.onBeforeSendHeaders({ urls: LOOPBACK_SOCKETS }, (details, callback) => {
      const current = this.#options.window();
      if (!current || current.lifetime.aborted || details.webContentsId !== current.contents.id) {
        callback({ cancel: true });
        return;
      }
      const signal = AbortSignal.any([current.lifetime, AbortSignal.timeout(OWNER_TIMEOUT_MS)]);
      current.owner.owner(signal).then(
        (owner) => {
          const requestHeaders = recordsHandshakeHeaders(details, owner);
          callback(requestHeaders ? { requestHeaders } : { cancel: true });
        },
        () => callback({ cancel: true }),
      );
    });
  }

  /** 给窗口回一条数据通道（端口或回环地址）；回复经 preload 投到页面。 */
  async connect(current: RecordsWindow): Promise<void> {
    const deliver = (offer: RecordLinkOffer, ports: MessagePortMain[] = []) => {
      if (!current.contents.isDestroyed())
        current.contents.postMessage(terminalRecordsChannels.link, offer, ports);
    };
    let owner: Awaited<ReturnType<OwnerSession["owner"]>>;
    try {
      owner = await current.owner.owner(
        AbortSignal.any([current.lifetime, AbortSignal.timeout(OWNER_TIMEOUT_MS)]),
      );
    } catch (error: unknown) {
      if (!current.lifetime.aborted) console.error(error);
      deliver({ kind: "unavailable" });
      return;
    }
    const { port1, port2 } = new MessageChannelMain();
    if (this.#options.openHosted(port1, owner.cookie)) {
      deliver({ kind: "port" }, [port2]);
      return;
    }
    port1.close();
    port2.close();
    const url = new URL(TERMINAL_RECORDS_PATH, owner.origin);
    url.protocol = "ws:";
    deliver({ kind: "websocket", url: url.href });
  }
}
