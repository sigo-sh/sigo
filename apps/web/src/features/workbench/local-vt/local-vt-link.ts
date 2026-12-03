// 终端的显示路径（ADR-0028，SIGO-285 起；SIGO-295 起唯一）：本机电脑与经中继的远程电脑都走这里。
// - 数据通道 worker 直接持有 WebSocket，core 的原始字节进解析 worker 里的 wasm 版 libghostty-vt，主线程不经手；
// - 渲染器直接读解析 worker 写的屏幕 SAB（帧号一变 Worker 自己画）；
// - 输入层在主线程：按键用主线程的 libghostty 编码器、按 SAB 里此刻的模式编码，编码后直接写进数据通道；
// - 接管按 ADR-0016 修订（SIGO-291）：后台挂着不算获得注意，窗格变为可见（`viewer.localVt.visibilityChanged(true)`、
//   挂上时可见、窗口回到前台）才发一条「接管 + RESIZE」，不等回执；本地画面在通道 worker 里当场按窗格尺寸 reflow，
//   之后的输入排到这次接管确认（新代次）之后。窗格尺寸变化、别处接手都不算获得注意，两端不来回抢尺寸。
// - 预定尺寸（SIGO-299，ADR-0016 2026-12-03 修订）：本机电脑后台挂着的终端在窗口几何稳定后由舞台按布局预定 PTY
//   尺寸（后台挂载的接管：租约挂起、不收输入），程序在看不见的地方重画；别的设备持有的不动。点开时尺寸仍不一致
//   （别的客户端收回过）由舞台的 prepare 兜底：保留旧画面，等程序按新尺寸重画完再切过去。
// - 回看历史按页从解析 worker 读（ScreenModel），搜索交给解析 worker 里的 libghostty（local-search.ts，SIGO-287）。
// SIGO-288：鼠标上报（主线程 libghostty mouse encoder，按 SAB 模式位）、OSC 8 超链接、modifyOtherKeys，
// 图片粘贴经数据通道交给 Companion 落盘再写路径（ADR-0027）。尚未接入：预测回显。
import type { TerminalRenderer } from "@sigo/terminal-renderer/client";
import type { ControlHolder, TerminalGrid, TerminalReference } from "@sigo/terminals/contract";
import type { Dispatch, SetStateAction } from "react";

import type { CanvasStage } from "../canvas-stage.ts";
import type { TakeoverNotice, ViewerConnection, ViewStatus } from "../terminal-session-types.ts";
import { exposeTerminalScreenHooks } from "../terminal-test-hooks.ts";
import type { AttachTerminalViewport } from "../terminal-viewport.ts";
import { localChannel, type LocalChannel, type RecordLinkSource } from "./local-channel.ts";
import { LocalVtAttention } from "./local-vt-attention.ts";
import { LocalVtInput } from "./local-vt-input.ts";
import { LocalVtStream } from "./local-vt-stream.ts";
import type { RemoteMountPolicy } from "./remote-mounts.ts";

export interface LocalVtPorts {
  /** 主区的单画布舞台（SIGO-286）：窗格位置与行列由它的布局引擎给。单个终端页没有。 */
  readonly stage?: CanvasStage | undefined;
  readonly viewer: ViewerConnection;
  readonly signal: AbortSignal;
  readonly reference: TerminalReference;
  readonly viewport: () => HTMLDivElement | null;
  readonly host: () => HTMLDivElement | null;
  readonly fontSize: () => number;
  readonly attachViewport: AttachTerminalViewport;
  readonly setGrid: (grid: TerminalGrid | undefined) => void;
  readonly setStatus: (status: ViewStatus) => void;
  readonly setError: Dispatch<SetStateAction<string>>;
  readonly setNotice: Dispatch<SetStateAction<TakeoverNotice | undefined>>;
  readonly reportViewers: (viewers: readonly ControlHolder[]) => void;
  /** 依赖的 core 或机器目标失联（SIGO-257/259）：输入暂停，画面留着最后一帧。 */
  readonly inputPaused?: (() => boolean) | undefined;
  /** 失联恢复后的自动重附着（SIGO-257）：首次接管沿用接管仲裁，别的设备持有时不抢。 */
  readonly recovery?: boolean | undefined;
  /** 恢复门控：新首帧与本次输入权就绪前为 true。 */
  readonly setRecoveryGated?: ((gated: boolean) => void) | undefined;
  /** 每画出一屏新画面时上报。 */
  readonly onFrame?: ((at: number) => void) | undefined;
  readonly expireHidden: () => void;
  /**
   * 经中继的远程电脑（SIGO-293）：数据流按挂载策略挂卸（当前 Space 全挂、最近访问 8 个、每台电脑 2 MB/s），
   * 断线自动重挂、撤权清画面；没有时是本机电脑（常挂）。
   */
  readonly remote?: RemoteVtPorts | undefined;
}

export interface RemoteVtPorts {
  readonly policy: RemoteMountPolicy;
  /** 这台电脑的传输材料（每次开通道调用一次）。 */
  readonly link: RecordLinkSource;
  /** 传输断了（不是撤权）：画面留着自动重挂，同时让工作台重读这台电脑，读不到就显示失联条。 */
  readonly dropped: () => void;
}

/** 开始观察：挂上数据通道，屏幕与尺寸都到了再挂视图。返回释放渲染器的回调。 */
export async function observeLocalVt(
  element: HTMLDivElement,
  renderer: TerminalRenderer,
  ports: LocalVtPorts,
): Promise<() => void> {
  exposeTerminalScreenHooks();
  const channel = await localChannel();
  if (ports.signal.aborted) return () => renderer.dispose();
  if (ports.remote) routeRemote(channel, ports.reference.environmentId, ports.remote.link);
  const stream = new LocalVtStream({ element, renderer, channel, ports });
  const attention = new LocalVtAttention({
    ...ports,
    mount: () => stream.mount,
    pty: () => stream.pty,
    drawn: () => stream.drawn,
    reportReady: () => stream.reportReady(),
  });
  const input = new LocalVtInput({
    element,
    channel,
    viewer: ports.viewer,
    attention,
    mount: () => stream.mount,
    model: () => stream.model,
    setError: ports.setError,
    paused: () => ports.inputPaused?.() ?? false,
  });
  stream.connect(attention, input);
  const stopAttention = listenForAttention(ports, attention);
  ports.viewer.localVt = {
    pasteImage: input.pasteImage,
    visibilityChanged(visible) {
      if (!visible) attention.hidden();
      stream.lease?.setVisible(visible);
      stream.mount?.setVisible(stream.drawing());
      // 窗格变为可见就是获得注意：按本窗格尺寸接管（不等回执）。
      if (visible) attention.claim(true);
    },
    cellChanged() {
      // 窗格尺寸没变，ResizeObserver 不会触发：舞台按新字格重排（followLayout 给行列），单终端页按视口重量。
      if (ports.stage) ports.stage.relayout();
      else attention.resized();
    },
    canRedraw: () => attention.canRedraw(),
    redraw: () => attention.redraw(),
  };
  ports.signal.addEventListener(
    "abort",
    () => {
      stopAttention();
      attention.dispose();
      input.settlePastes();
      stream.dispose();
      delete ports.viewer.localVt;
    },
    { once: true },
  );
  stream.start();
  return () => stream.release();
}

/** 尺寸跟窗格：持有输入权时窗格变了就改 PTY 尺寸；获得注意（窗口回到前台、页面变可见）时接管。 */
function listenForAttention(ports: LocalVtPorts, attention: LocalVtAttention): () => void {
  const resizeObserver = new ResizeObserver(() => attention.resized());
  const container = ports.viewport();
  if (container) resizeObserver.observe(container);
  const onAttention = () => attention.claim(true);
  const onVisibility = () => {
    if (document.visibilityState === "visible") attention.claim(true);
  };
  window.addEventListener("focus", onAttention);
  document.addEventListener("visibilitychange", onVisibility);
  return () => {
    resizeObserver.disconnect();
    window.removeEventListener("focus", onAttention);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}

/** 登记远程电脑的传输来源（每台电脑一次）。 */
const routedComputers = new WeakMap<LocalChannel, Set<string>>();
function routeRemote(channel: LocalChannel, environmentId: string, link: RecordLinkSource) {
  let routed = routedComputers.get(channel);
  if (!routed) {
    routed = new Set();
    routedComputers.set(channel, routed);
  }
  if (routed.has(environmentId)) return;
  routed.add(environmentId);
  channel.route(environmentId, link);
}
