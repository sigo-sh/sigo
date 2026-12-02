import wasmUrl from "@sigo/terminal-vt/ghostty-vt.wasm?url";
// 本地呈现路径的主线程一侧（ADR-0028，SIGO-285）：一页一个数据通道 worker；主线程编译一次 wasm 版
// libghostty-vt，交给 worker 里的解析引擎，自己再起一个只做按键编码的小实例。主线程不收终端字节：
// worker 只回屏幕 SAB、PTY 尺寸与控制状态。
import { createKeyEncoder, type KeyEncoder } from "@sigo/terminal-vt/input";
import type { TerminalReference } from "@sigo/terminals/contract";

import { terminalHostReady } from "../../desktop/terminal-host.ts";
import { fromChannelSchema, type FromChannel, type ToChannel } from "./channel-protocol.ts";

type Reply = Extract<FromChannel, { t: "history" | "search" | "failed" }>;
export type LocalHistory = Extract<FromChannel, { t: "history" }>;
export type LocalSearch = Extract<FromChannel, { t: "search" }>;

/** 一个挂载收到的事件（已按挂载分发）。 */
export type LocalMountEvent =
  | Exclude<FromChannel, { t: "end" } | Reply>
  | { t: "end"; reason: string };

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
  resize(cols: number, rows: number): void;
  setVisible(visible: boolean): void;
  /** 已编码好的输入字节；没有输入权时 worker 排到接管回执之后。 */
  input(data: Uint8Array): void;
  /** 本地历史第 `start` 行起（0 最旧）至多 `count` 行，带读取时的 SAB 帧号（SIGO-287）。 */
  history(start: number, count: number): Promise<LocalHistory>;
  /** 在本地屏幕与历史里搜索，匹配从新到旧（SIGO-287）。 */
  search(needle: string, options: { caseSensitive: boolean; limit: number }): Promise<LocalSearch>;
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

/** 本页能不能走本地呈现：要跨源隔离（SharedArrayBuffer）。WebKit 不认 COEP credentialless，这时为 false。 */
export function localPresentationAvailable(): boolean {
  return typeof crossOriginIsolated === "boolean" && crossOriginIsolated;
}

/**
 * 过渡开关（SIGO-285 Tracer）：本地呈现路径还没有回看历史、搜索、鼠标上报、图片粘贴，默认不打开，
 * 免得日常使用的本机页面回退；本页 localStorage `sigo:local-presentation` 为 `on` 时打开（验收与体验测量用）。
 * 能力补齐后由后续票改为默认、随 Host 删除（SIGO-295）一起去掉。
 */
export const LOCAL_PRESENTATION_SWITCH = "sigo:local-presentation";

function switchedOn(): boolean {
  try {
    return localStorage.getItem(LOCAL_PRESENTATION_SWITCH) === "on";
  } catch {
    // 存储被禁用（隐私模式等）：按默认关。
    return false;
  }
}

/**
 * 这个窗格走不走本地呈现路径：开关打开、跨源隔离，且不在桌面壳里（桌面本机仍走 Host，直到 SIGO-289）。
 * 调用方另查是不是本机电脑（经中继的仍走 Host，直到 SIGO-293）。
 */
export async function localPresentationRoute(): Promise<boolean> {
  return switchedOn() && localPresentationAvailable() && !(await terminalHostReady());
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
    if (message.t === "end") {
      for (const waiting of pending.values()) waiting.reject(new LocalQueryFailed());
      pending.clear();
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
          if (!listeners.delete(id)) return;
          post({ t: "unmount", mountId: id });
        },
      };
    },
  };
}
