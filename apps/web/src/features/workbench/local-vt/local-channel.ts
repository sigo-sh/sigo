import wasmUrl from "@sigo/terminal-vt/ghostty-vt.wasm?url";
// 本地呈现路径的主线程一侧（ADR-0028，SIGO-285）：一页一个数据通道 worker；主线程编译一次 wasm 版
// libghostty-vt，交给 worker 里的解析引擎，自己再起一个只做按键编码的小实例。主线程不收终端字节：
// worker 只回屏幕 SAB、PTY 尺寸与控制状态。
import { createKeyEncoder, type KeyEncoder } from "@sigo/terminal-vt/input";
import { TERMINAL_RECORDS_PATH, type TerminalReference } from "@sigo/terminals/contract";

import { readDesktopBridge } from "../../desktop/desktop-workbench.ts";
import { requestDesktopRecordLink } from "../../desktop/terminal-records.ts";
import {
  fromChannelSchema,
  type FromChannel,
  type RecordLinkOffer,
  type ToChannel,
} from "./channel-protocol.ts";
import { localPresentationEnabled } from "./local-presentation-switch.ts";

/** 一个挂载收到的事件（已按挂载分发）。 */
export type LocalMountEvent = Exclude<FromChannel, { t: "end" }> | { t: "end"; reason: string };

export interface LocalMount {
  readonly id: number;
  /** 接管加 RESIZE（不等回执，ADR-0016 修订）；返回 takeId。 */
  take(cols: number, rows: number): number;
  resize(cols: number, rows: number): void;
  setVisible(visible: boolean): void;
  /** 已编码好的输入字节；没有输入权时 worker 排到接管回执之后。 */
  input(data: Uint8Array): void;
  dispose(): void;
}

export interface LocalChannel {
  readonly keys: KeyEncoder;
  mount(
    reference: TerminalReference,
    visible: boolean,
    onEvent: (event: LocalMountEvent) => void,
  ): LocalMount;
}

/** 这个窗格走不走本地呈现路径（见 {@link localPresentationEnabled}）。 */
export function localPresentationRoute(): Promise<boolean> {
  return Promise.resolve(localPresentationEnabled());
}

/**
 * 数据通道的传输：桌面向主进程要（托管 Companion 时是直达它的 MessagePort，否则是它的回环 WebSocket）；
 * 浏览器是本页同源的 WebSocket（cookie 同源自动带上）。
 */
async function recordLink(): Promise<RecordLinkOffer> {
  const desktop = readDesktopBridge();
  const requested = desktop && requestDesktopRecordLink(desktop);
  if (requested) return requested;
  const url = new URL(TERMINAL_RECORDS_PATH, location.origin);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return { kind: "websocket", url: url.href };
}

let channel: Promise<LocalChannel> | undefined;

/** 页面共用的数据通道（第一次用时建）。 */
export function localChannel(): Promise<LocalChannel> {
  channel ??= createLocalChannel();
  return channel;
}

async function createLocalChannel(): Promise<LocalChannel> {
  const module = await WebAssembly.compileStreaming(fetch(wasmUrl));
  const keys = await createKeyEncoder(module);
  const worker = new Worker(new URL("./channel-worker.ts", import.meta.url), {
    type: "module",
    name: "sigo-terminal-channel",
  });
  const post = (message: ToChannel, transfer: Transferable[] = []) =>
    worker.postMessage(message, transfer);
  post({ t: "init", module });
  const listeners = new Map<number, (event: LocalMountEvent) => void>();
  let nextMount = 1;
  let nextTake = 1;
  worker.addEventListener("message", (event: MessageEvent<unknown>) => {
    const parsed = fromChannelSchema.safeParse(event.data);
    if (!parsed.success) return;
    const message = parsed.data;
    if (message.t === "link") {
      void recordLink().then((link) =>
        post({ t: "link", link }, link.kind === "port" ? [link.port] : []),
      );
      return;
    }
    if (message.t === "end") {
      // 整条通道结束：挂着的窗格都按断开处理（之后新挂载会重开通道）。
      for (const listener of listeners.values()) listener(message);
      listeners.clear();
      return;
    }
    listeners.get(message.mountId)?.(message);
    if (message.t === "unmounted") listeners.delete(message.mountId);
  });
  return {
    keys,
    mount(reference, visible, onEvent) {
      const id = nextMount++;
      listeners.set(id, onEvent);
      post({
        t: "mount",
        mountId: id,
        visible,
        environmentId: reference.environmentId,
        coreId: reference.coreId,
        address: reference.address,
      });
      return {
        id,
        take(cols, rows) {
          const takeId = nextTake++;
          post({ t: "take", mountId: id, takeId, cols, rows });
          return takeId;
        },
        resize: (cols, rows) => post({ t: "resize", mountId: id, cols, rows }),
        setVisible: (next) => post({ t: "visibility", mountId: id, visible: next }),
        input(data) {
          const copy = data.slice();
          post({ t: "input", mountId: id, data: copy }, [copy.buffer]);
        },
        dispose() {
          if (!listeners.delete(id)) return;
          post({ t: "unmount", mountId: id });
        },
      };
    },
  };
}
