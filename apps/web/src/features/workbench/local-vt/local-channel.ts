import wasmUrl from "@sigo/terminal-vt/ghostty-vt.wasm?url";
// 本地呈现路径的主线程一侧（ADR-0028，SIGO-285）：一页一个数据通道 worker；主线程编译一次 wasm 版
// libghostty-vt，交给 worker 里的解析引擎，自己再起一个只做按键编码的小实例。主线程不收终端字节：
// worker 只回屏幕 SAB、PTY 尺寸与控制状态。
import { createInputEncoders, type KeyEncoder, type MouseEncoder } from "@sigo/terminal-vt/input";
import {
  TERMINAL_RECORDS_PATH,
  type TerminalImageType,
  type TerminalReference,
} from "@sigo/terminals/contract";

import { pageOrigin } from "../../account/page-location.ts";
import { readDesktopBridge } from "../../desktop/desktop-workbench.ts";
import { requestDesktopRecordLink } from "../../desktop/terminal-records.ts";
import {
  fromChannelSchema,
  type FromChannel,
  type RecordLinkOffer,
  type ToChannel,
} from "./channel-protocol.ts";

type Reply = Extract<FromChannel, { t: "history" | "search" | "failed" }>;
export type LocalHistory = Extract<FromChannel, { t: "history" }>;
export type LocalSearch = Extract<FromChannel, { t: "search" }>;

/** 一个挂载收到的事件（已按挂载分发）。 */
export type LocalMountEvent =
  | Exclude<FromChannel, { t: "end" | "link" | "traffic" } | Reply>
  | { t: "end"; reason: string }
  /** 上次报告之后收到的终端输出字节（SIGO-293）。 */
  | { t: "traffic"; bytes: number };

/**
 * 某台电脑的传输从哪来（SIGO-293）：没登记的电脑按本页所在壳给本机传输；经中继的远程电脑登记自己的隧道材料
 * （每次开通道调用一次，证明是一次性的）。
 */
export type RecordLinkSource = () => Promise<RecordLinkOffer>;

/** 本地历史或搜索没有结果（挂载已卸、解析 worker 重建、通道断开）。 */
export class LocalQueryFailed extends Error {
  constructor() {
    super("本地终端读取失败");
    this.name = "LocalQueryFailed";
  }
}

export interface LocalMount {
  readonly id: number;
  /** 接管加 RESIZE（不等回执，ADR-0016 修订）；返回 takeId。 */
  take(cols: number, rows: number): number;
  /**
   * 预定尺寸（SIGO-299）：后台挂载的接管，Companion 只改 PTY 尺寸、租约挂起，不算获得注意。与 take 同一条
   * 记录（挂载此刻不可见），回执同样按 takeId 对账；埋点单独记。
   */
  presize(cols: number, rows: number): number;
  /** 点击兜底（SIGO-299）：程序按这个尺寸重画完时来一条 `redrawn` 事件。 */
  redraw(cols: number, rows: number): void;
  resize(cols: number, rows: number): void;
  setVisible(visible: boolean): void;
  /** 已编码好的输入字节；没有输入权时 worker 排到接管回执之后。 */
  input(data: Uint8Array): void;
  /** 回应 `retake`：这次接管不了，被拒的输入丢弃（worker 回 `unsent`）。 */
  dropUnsent(): void;
  /** 一整张图片交给通道（与输入同一条队列）；返回 pasteId，结果以 `paste` 事件回来。 */
  pasteImage(type: TerminalImageType, bracketed: boolean, data: Uint8Array<ArrayBuffer>): number;
  /** 取消尚未提交的图片粘贴。 */
  cancelPaste(pasteId: number): void;
  /** 本地历史第 `start` 行起（0 最旧）至多 `count` 行，带读取时的 SAB 帧号（SIGO-287）。 */
  history(start: number, count: number): Promise<LocalHistory>;
  /** 在本地屏幕与历史里搜索，匹配从新到旧（SIGO-287）。 */
  search(needle: string, options: { caseSensitive: boolean; limit: number }): Promise<LocalSearch>;
  dispose(): void;
}

export interface LocalChannel {
  readonly keys: KeyEncoder;
  readonly mouse: MouseEncoder;
  mount(
    reference: TerminalReference,
    visible: boolean,
    onEvent: (event: LocalMountEvent) => void,
  ): LocalMount;
  /** 登记某台远程电脑的传输来源（SIGO-293）；返回注销函数。 */
  route(environmentId: string, source: RecordLinkSource): () => void;
}

/**
 * 本页能不能显示终端：解析 worker 与渲染器共享屏幕 SAB，要跨源隔离（ADR-0028）。Companion 回环页面、桌面壳与
 * 托管 Web 站都返回 COOP same-origin + COEP require-corp，Safari 同样成立。
 */
export function localPresentationAvailable(): boolean {
  return typeof crossOriginIsolated === "boolean" && crossOriginIsolated;
}

/**
 * 数据通道的传输：桌面向主进程要（托管 Companion 时是直达它的 MessagePort，否则是它的回环 WebSocket）；
 * 浏览器是本页同源的 WebSocket（cookie 同源自动带上）。
 */
async function recordLink(): Promise<RecordLinkOffer> {
  const desktop = readDesktopBridge();
  const requested = desktop && requestDesktopRecordLink(desktop);
  if (requested) return requested;
  const url = new URL(TERMINAL_RECORDS_PATH, pageOrigin());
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
  const { keys, mouse } = await createInputEncoders(module);
  const worker = new Worker(new URL("./channel-worker.ts", import.meta.url), {
    type: "module",
    name: "sigo-terminal-channel",
  });
  const post = (message: ToChannel, transfer: Transferable[] = []) =>
    worker.postMessage(message, transfer);
  post({ t: "init", module });
  const listeners = new Map<number, (event: LocalMountEvent) => void>();
  /** 每个挂载在哪台电脑的传输上（整条传输结束时只通知它上面的挂载）。 */
  const mountRoutes = new Map<number, string>();
  const sources = new Map<string, RecordLinkSource>();
  // 验收埋点（只在开发服务器与测试构建里）：本页经数据通道发出的接管，按发出顺序（终端地址与行列）。
  // 接管记录在 worker 的 WebSocket 里，页面探针看不到。
  const takes: { address: string; cols: number; rows: number }[] = [];
  /** 预定尺寸（SIGO-299）单独记，接管计数不受影响。 */
  const presizes: { address: string; cols: number; rows: number }[] = [];
  if (import.meta.env.DEV || import.meta.env.VITE_SIGO_TEST_HOOKS === "1") {
    Reflect.set(globalThis, "sigoLocalTakes", takes);
    Reflect.set(globalThis, "sigoLocalPresizes", presizes);
  }
  let nextPaste = 1;
  const pending = new Map<
    number,
    { readonly resolve: (reply: Reply) => void; readonly reject: (error: Error) => void }
  >();
  let nextMount = 1;
  let nextTake = 1;
  let nextRequest = 1;
  function request(message: Extract<ToChannel, { t: "history" | "search" }>): Promise<Reply> {
    return new Promise<Reply>((resolve, reject) => {
      pending.set(message.req, { resolve, reject });
      post(message);
    });
  }
  worker.addEventListener("message", (event: MessageEvent<unknown>) => {
    const parsed = fromChannelSchema.safeParse(event.data);
    if (!parsed.success) return;
    const message = parsed.data;
    if (message.t === "history" || message.t === "search" || message.t === "failed") {
      const waiting = pending.get(message.req);
      pending.delete(message.req);
      waiting?.resolve(message);
      return;
    }
    if (message.t === "link") {
      const route = message.route;
      const source = sources.get(route) ?? recordLink;
      void source()
        .catch((): RecordLinkOffer => ({ kind: "unavailable" }))
        .then((link) => post({ t: "link", route, link }, link.kind === "port" ? [link.port] : []));
      return;
    }
    if (message.t === "traffic") {
      for (const { mountId, bytes } of message.counts)
        listeners.get(mountId)?.({ t: "traffic", bytes });
      return;
    }
    if (message.t === "end") {
      for (const waiting of pending.values()) waiting.reject(new LocalQueryFailed());
      pending.clear();
      // 这台电脑的整条通道结束：它上面挂着的窗格都按断开处理（之后新挂载会重开通道）。
      for (const [id, route] of mountRoutes) {
        if (route !== message.route) continue;
        listeners.get(id)?.(message);
        listeners.delete(id);
        mountRoutes.delete(id);
      }
      return;
    }
    listeners.get(message.mountId)?.(message);
    if (message.t === "unmounted") {
      listeners.delete(message.mountId);
      mountRoutes.delete(message.mountId);
    }
  });
  return {
    keys,
    mouse,
    route(environmentId, source) {
      sources.set(environmentId, source);
      return () => {
        if (sources.get(environmentId) === source) sources.delete(environmentId);
      };
    },
    mount(reference, visible, onEvent) {
      const id = nextMount++;
      listeners.set(id, onEvent);
      mountRoutes.set(id, reference.environmentId);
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
          takes.push({ address: reference.address, cols, rows });
          post({ t: "take", mountId: id, takeId, cols, rows });
          return takeId;
        },
        presize(cols, rows) {
          const takeId = nextTake++;
          presizes.push({ address: reference.address, cols, rows });
          post({ t: "take", mountId: id, takeId, cols, rows });
          return takeId;
        },
        resize: (cols, rows) => post({ t: "resize", mountId: id, cols, rows }),
        redraw: (cols, rows) => post({ t: "redraw", mountId: id, cols, rows }),
        setVisible: (next) => post({ t: "visibility", mountId: id, visible: next }),
        input(data) {
          const copy = data.slice();
          post({ t: "input", mountId: id, data: copy }, [copy.buffer]);
        },
        dropUnsent: () => post({ t: "dropUnsent", mountId: id }),
        pasteImage(type, bracketed, data) {
          const pasteId = nextPaste++;
          post({ t: "image", mountId: id, pasteId, type, bracketed, data }, [data.buffer]);
          return pasteId;
        },
        cancelPaste: (pasteId) => post({ t: "pasteCancel", mountId: id, pasteId }),
        async history(start, count) {
          const reply = await request({
            t: "history",
            mountId: id,
            req: nextRequest++,
            start,
            count,
          });
          if (reply.t !== "history") throw new LocalQueryFailed();
          return reply;
        },
        async search(needle, { caseSensitive, limit }) {
          const reply = await request({
            t: "search",
            mountId: id,
            req: nextRequest++,
            needle,
            caseSensitive,
            limit,
          });
          if (reply.t !== "search") throw new LocalQueryFailed();
          return reply;
        },
        dispose() {
          mountRoutes.delete(id);
          if (!listeners.delete(id)) return;
          post({ t: "unmount", mountId: id });
        },
      };
    },
  };
}
