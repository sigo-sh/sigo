// 一个本地终端窗格的数据流挂载与视图（ADR-0028）：挂上数据通道，屏幕 SAB 与本地网格都到了再挂终端视图并登记到
// 舞台；画面一帧一帧跟着 SAB。经中继的远程电脑按挂载策略挂卸（SIGO-293）：断线留着旧画面按退避重挂，重挂后第一屏
// 收齐才换上；撤权立即结束并清掉画面。挂载的事件按类分给接管（LocalVtAttention）与输入（LocalVtInput）。
import type { TerminalRenderer } from "@sigo/terminal-renderer/client";
import { mountTerminalView, type TerminalView } from "@sigo/terminal-view";
import type { TerminalGrid } from "@sigo/terminals/contract";

import { currentTerminalLook } from "../../settings/terminal-appearance.ts";
import { isForwardedHostKey, terminalKeyPolicy } from "../shortcuts.ts";
import { terminalClipboardWrite } from "../terminal-clipboard.ts";
import { cardSurface } from "../terminal-session-types.ts";
import type { AttachTerminalViewport } from "../terminal-viewport.ts";
import {
  LocalQueryFailed,
  type LocalChannel,
  type LocalMount,
  type LocalMountEvent,
} from "./local-channel.ts";
import { localSearchHost } from "./local-search.ts";
import type { LocalVtAttention } from "./local-vt-attention.ts";
import type { LocalVtInput } from "./local-vt-input.ts";
import type { LocalVtPorts } from "./local-vt-link.ts";
import { remoteMountKey, type RemoteMountLease } from "./remote-mounts.ts";
import { ScreenModel } from "./screen-model.ts";

/** 断线后重挂的退避。 */
const RETRY_MIN_MS = 500;
const RETRY_MAX_MS = 8000;
/** 重排后等新宽度的历史页、把阅读位置放回的上限；之后保持浏览器给的位置。 */
const REFLOW_RESTORE_MS = 2000;

type StreamEvent = Extract<LocalMountEvent, { t: "screen" | "ready" | "unmounted" | "end" }>;

export interface StreamParts {
  readonly element: HTMLDivElement;
  readonly renderer: TerminalRenderer;
  readonly channel: LocalChannel;
  readonly ports: LocalVtPorts;
}

export class LocalVtStream {
  readonly #parts: StreamParts;
  #attention!: LocalVtAttention;
  #input!: LocalVtInput;
  /** 挂载策略里这个终端的键。 */
  readonly #address: string;
  readonly #lease: RemoteMountLease | undefined;
  #mount: LocalMount | undefined;
  #model: ScreenModel | undefined;
  /** core 回报的 PTY 尺寸（标题栏行列）。 */
  #pty: TerminalGrid | undefined;
  /** 本地画面的网格（通道 worker 定：接管或改尺寸时本地先定，别人持有时跟 PTY）。 */
  #drawn: TerminalGrid | undefined;
  /** 重挂后新挂载的屏幕：第一屏收齐（ready）前先不换上，主区保留旧画面（SIGO-293）。 */
  #heldScreen: SharedArrayBuffer | undefined;
  /** 这次挂载的第一屏已收齐（ready 可能早于视图挂上）。 */
  #firstScreen = false;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  #retryDelay = RETRY_MIN_MS;
  #released = false;
  #frame = 0;
  /** 重排后把正在读的历史放回原位（等新宽度的历史页到）：返回 true 即完成；超时放弃。 */
  #restoreReflow: { run: () => boolean; until: number } | undefined;
  #detachViewport: ReturnType<AttachTerminalViewport> | undefined;
  #leaveStage: (() => void) | undefined;

  constructor(parts: StreamParts) {
    this.#parts = parts;
    const { reference, remote } = parts.ports;
    this.#address = remoteMountKey(reference.coreId, reference.address);
    this.#lease = remote?.policy.lease(
      this.#address,
      (mounted) => (mounted ? this.attach() : this.detach()),
      () => this.#attention.prepare(),
    );
  }

  /** 接上接管与输入（三者互相引用，构造后连一次）。 */
  connect(attention: LocalVtAttention, input: LocalVtInput): void {
    this.#attention = attention;
    this.#input = input;
  }

  get mount(): LocalMount | undefined {
    return this.#mount;
  }
  get model(): ScreenModel | undefined {
    return this.#model;
  }
  get pty(): TerminalGrid | undefined {
    return this.#pty;
  }
  get drawn(): TerminalGrid | undefined {
    return this.#drawn;
  }
  get lease(): RemoteMountLease | undefined {
    return this.#lease;
  }

  /** 前台可见或正在场景槽里准备：都要收画面、画画面。 */
  drawing(): boolean {
    const { viewer } = this.#parts.ports;
    return viewer.visible || !!viewer.preparing;
  }

  /** 本机电脑常挂；远程电脑按挂载策略（正在看的、当前 Space、最近访问）。 */
  start(): void {
    if (!this.#lease || this.#lease.mounted || this.drawing()) this.attach();
  }

  attach(): void {
    if (this.#mount || this.#parts.ports.signal.aborted) return;
    clearTimeout(this.#retryTimer);
    this.#retryTimer = undefined;
    this.#firstScreen = false;
    const attached: LocalMount = this.#parts.channel.mount(
      this.#parts.ports.reference,
      this.drawing(),
      (event) => {
        if (this.#mount === attached) this.#route(event);
      },
    );
    this.#mount = attached;
  }

  /** 卸下数据流（远程电脑按策略卸下或断线）：画面留着最后一帧，接管状态清掉。 */
  detach(): void {
    const current = this.#mount;
    this.#mount = undefined;
    this.#heldScreen = undefined;
    this.#attention.reset();
    this.#parts.ports.remote?.policy.screenReady(this.#address, false);
    current?.dispose();
  }

  /** 第一屏到了且（准备中时）PTY 已是窗格尺寸：告诉挂载策略可以切过去了。 */
  reportReady(): void {
    if (!this.#firstScreen || !this.#parts.ports.viewer.terminal) return;
    if (!this.#attention.settlePrepared()) return;
    this.#parts.ports.remote?.policy.screenReady(this.#address, true);
  }

  /** 释放渲染器（只一次）。 */
  release(): void {
    if (this.#released) return;
    this.#released = true;
    this.#parts.renderer.dispose();
  }

  /** 窗格卸下：停掉帧循环、离开舞台、卸下数据流。 */
  dispose(): void {
    cancelAnimationFrame(this.#frame);
    this.#leaveStage?.();
    this.#detachViewport?.dispose();
    clearTimeout(this.#retryTimer);
    this.detach();
    this.#lease?.release();
  }

  /** 舞台就地把窗格换到前台：视口同步排好、定位到最新。 */
  reveal(): void {
    this.#detachViewport?.reveal();
  }

  #route(event: LocalMountEvent) {
    if (this.#parts.ports.signal.aborted) return;
    switch (event.t) {
      case "screen":
      case "ready":
      case "unmounted":
      case "end":
        return this.#stream(event);
      case "control":
        return this.#attention.control(event);
      case "retake":
        return this.#attention.retake();
      case "redrawn":
        return this.#attention.cancelRedraws();
      case "winch":
        return this.#attention.programRedraws(event.redraws);
      case "size":
        this.#pty = { cols: event.cols, rows: event.rows };
        return this.#parts.ports.setGrid(this.#pty);
      case "grid": {
        const restore = this.#detachViewport?.rememberReflow(event.cols);
        if (restore)
          this.#restoreReflow = { run: restore, until: performance.now() + REFLOW_RESTORE_MS };
        this.#drawn = { cols: event.cols, rows: event.rows };
        this.#parts.ports.viewer.terminal?.resize(event.cols, event.rows);
        // 本端定网格（持有或接管已发出）：画面就是按本窗格排的，不需要「完整画面」缩放，回到原字号。
        if (this.#attention.ownsGrid()) this.#detachViewport?.commitGrid(true);
        return this.#mountWhenReady();
      }
      case "unsent":
        return this.#parts.ports.setError("Input was not sent.");
      case "unknown":
        return this.#parts.ports.setError("Input outcome unknown. Check the terminal first.");
      case "paste":
        return this.#input.pasted(event.pasteId, event.result);
      case "clipboard":
        return this.#clipboard(event.text);
    }
  }

  #stream(event: StreamEvent) {
    switch (event.t) {
      case "screen":
        // 远程终端重挂（断线恢复、策略挂回）：已有画面时先留着旧的，第一屏收齐再换（不闪空白、不出半截画面）。
        if (this.#parts.ports.remote && this.#model && this.#parts.ports.viewer.terminal)
          this.#heldScreen = event.buffer;
        else this.#showScreen(event.buffer);
        return this.#mountWhenReady();
      case "ready":
        this.#retryDelay = RETRY_MIN_MS;
        this.#firstScreen = true;
        if (this.#heldScreen) {
          this.#showScreen(this.#heldScreen);
          this.#heldScreen = undefined;
          this.#parts.ports.viewer.terminal?.refresh();
        }
        return this.reportReady();
      case "unmounted":
        return this.#unmounted(event.reason);
      case "end":
        return this.#ended(event.reason);
    }
  }

  #unmounted(reason: Extract<LocalMountEvent, { t: "unmounted" }>["reason"]) {
    const { ports } = this.#parts;
    this.#input.settlePastes();
    this.#attention.cancelRedraws();
    // 远程电脑上挂载数到上限、或被别处卸下：留着画面，稍后按策略重挂。
    if (ports.remote && (reason === "limit" || reason === "unmounted"))
      return this.#reconnectLater();
    if (!ports.viewer.visible) ports.expireHidden();
    ports.setStatus(
      reason === "terminal_unavailable" || reason === "terminal_ended" ? "unavailable" : "closed",
    );
    ports.viewer.disconnect();
  }

  #ended(reason: string) {
    const { ports } = this.#parts;
    this.#input.settlePastes();
    if (ports.remote && reason === "access_revoked") {
      // 撤权立即结束整条通道并清掉画面（ADR-0028）。
      this.#clearScreen();
      ports.setStatus("closed");
      ports.viewer.disconnect();
      return;
    }
    // 远程电脑断线、Companion 重启、换 core：自动恢复，重挂后重新显示最新画面。
    if (ports.remote) {
      ports.remote.dropped();
      return this.#reconnectLater();
    }
    if (!ports.viewer.visible) ports.expireHidden();
    ports.setStatus("closed");
    ports.viewer.disconnect();
  }

  /** 远程电脑断线（不是撤权）：留着旧画面，按退避重挂；重挂后第一屏到了才换上最新画面。 */
  #reconnectLater() {
    this.detach();
    if (this.#parts.ports.signal.aborted || this.#retryTimer !== undefined) return;
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = undefined;
      if (this.#lease?.mounted) this.attach();
    }, this.#retryDelay);
    this.#retryDelay = Math.min(this.#retryDelay * 2, RETRY_MAX_MS);
  }

  /** 撤权：立即结束并清掉画面（不留这台电脑的终端内容）。 */
  #clearScreen() {
    this.detach();
    this.#leaveStage?.();
    this.#leaveStage = undefined;
    cancelAnimationFrame(this.#frame);
    const { viewer } = this.#parts.ports;
    viewer.terminal?.dispose();
    delete viewer.terminal;
    this.#model = undefined;
    this.release();
  }

  #clipboard(text: string) {
    const { viewer, host } = this.#parts.ports;
    const allowed = terminalClipboardWrite(text, {
      paneFocused: viewer.terminal?.hasFocus() ?? false,
      windowFocused: document.hasFocus(),
      visible: viewer.visible && !host()?.closest("[hidden]"),
    });
    // 写失败（浏览器不给权限）不打扰用户：程序那边本来就收不到回执。
    if (allowed !== undefined) void navigator.clipboard?.writeText(allowed).catch(() => undefined);
  }

  #showScreen(buffer: SharedArrayBuffer) {
    if (this.#model) this.#model.replace(buffer);
    else
      this.#model = new ScreenModel(buffer, (start, count) =>
        this.#mount ? this.#mount.history(start, count) : Promise.reject(new LocalQueryFailed()),
      );
    this.#parts.renderer.attachScreen(buffer);
  }

  /** 画面一帧一帧跟着 SAB：帧号变了就让视图（输入层、读屏层、光标位置）刷新一次。画面本身由渲染器画。 */
  #follow = () => {
    if (this.#parts.ports.signal.aborted) return;
    if (this.#model?.sync()) {
      this.#parts.ports.viewer.terminal?.refresh();
      this.#parts.ports.onFrame?.(Date.now());
      this.#detachViewport?.historySynced();
      const restore = this.#restoreReflow;
      if (restore && (restore.run() || performance.now() > restore.until))
        this.#restoreReflow = undefined;
    }
    this.#frame = requestAnimationFrame(this.#follow);
  };

  #mountWhenReady() {
    const { ports, renderer } = this.#parts;
    const { viewer } = ports;
    if (viewer.terminal || !this.#model || !this.#drawn) return;
    const view = this.#mountView(this.#model, this.#drawn);
    viewer.terminal = view;
    viewer.painted = true;
    ports.setStatus("viewing");
    const container = ports.viewport();
    const attention = this.#attention;
    if (ports.stage && container)
      this.#leaveStage = ports.stage.registerPane({
        renderer,
        viewport: container,
        cell: () => view.cellSize,
        onGrid: (grid) => attention.followLayout(grid),
        onPresented: (shown) => {
          if (attention.presentedChanged(shown)) this.reveal();
        },
        // 远程电脑按挂载策略挂卸、点击时等第一屏（SIGO-293），不预定尺寸。
        ...(!ports.remote && {
          presize: (grid: TerminalGrid) => attention.presize(grid),
          prepare: (signal: AbortSignal) => attention.prepareRedraw(signal),
        }),
      });
    this.#follow();
    // 挂上前就被点了（等第一屏）：布局引擎给出行列时（followLayout）补上接管。
    this.reportReady();
    // 窗格挂上时可见（打开终端、切到这个标签）就是获得注意；后台挂着的不算（claim 看可见性）。
    attention.claim(true);
  }

  #mountView(screen: ScreenModel, size: TerminalGrid): TerminalView {
    const { ports, element, renderer } = this.#parts;
    const { look, theme, fontFamily } = currentTerminalLook();
    const search = (needle: string, options: Parameters<LocalMount["search"]>[1]) =>
      this.#mount ? this.#mount.search(needle, options) : Promise.reject(new LocalQueryFailed());
    const view = mountTerminalView(element, {
      ...size,
      appearance: { fontSize: ports.fontSize(), fontFamily, theme },
      label: "Terminal input",
      inputTabIndex: -1,
      allowHostKey: isForwardedHostKey,
      ...terminalKeyPolicy,
      externalScroll: true,
      model: screen,
      renderer,
      host: localSearchHost({ search }, () => this.#model),
    });
    ports.viewer.look = look;
    const container = ports.viewport();
    container?.style.setProperty("--surface-terminal", theme.background ?? "");
    const surface = cardSurface(container);
    if (surface) {
      view.setSurface(surface);
      container?.style.setProperty("--surface-terminal", surface);
    }
    this.#detachViewport = ports.attachViewport(view, screen, () => this.#attention.ownsGrid());
    view.setVisible(this.drawing());
    view.on("input", this.#input.input);
    view.on("focus", (focused) => this.#input.focus(focused, screen));
    return view;
  }
}
