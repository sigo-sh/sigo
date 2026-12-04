// 一个本地终端窗格的接管与尺寸（ADR-0016 修订，SIGO-291/299）：
// - 获得注意（窗格变为可见、挂上时可见、窗口回到前台、舞台就地切过来）才按本窗格尺寸发「接管 + RESIZE」，不等回执；
//   后台挂着、窗格尺寸变化、别处接手都不算获得注意，两端不来回抢尺寸。
// - 本端持有时 PTY 跟着布局引擎给的行列走；后台终端几何稳定后由舞台预定尺寸（presize：租约挂起、不收输入）。
// - 点开前尺寸仍不一致时由舞台的 prepare 兜底：改尺寸并等程序重画完（`redrawn`）。
// - 被接走的一端重新获得注意时先撤提示条、等窗格重排，再一次接管到位。
// 只管接管状态与尺寸请求；数据流挂载与输入由 local-vt-stream / local-vt-input 负责。
import type { ControlHolder, TerminalGrid } from "@sigo/terminals/contract";
import type { Dispatch, SetStateAction } from "react";

import type { CanvasStage } from "../canvas-stage.ts";
import {
  hasAttention,
  preferredGrid,
  type TakeoverNotice,
  type ViewerConnection,
} from "../terminal-session-types.ts";
import type { LocalMount, LocalMountEvent } from "./local-channel.ts";

/** 重新获得注意时最多等提示条撤掉这么多帧，之后照常接管。 */
const BANNER_WAIT_FRAMES = 6;
/** 重绘时缩小的尺寸留多久再改回：程序要先读到缩小后的尺寸。 */
const REDRAW_RESTORE_MS = 100;

type ControlEvent = Extract<LocalMountEvent, { t: "control" }>;

export interface AttentionPorts {
  readonly viewer: ViewerConnection;
  readonly signal: AbortSignal;
  readonly stage?: CanvasStage | undefined;
  readonly viewport: () => HTMLDivElement | null;
  readonly host: () => HTMLDivElement | null;
  readonly setError: Dispatch<SetStateAction<string>>;
  readonly setNotice: Dispatch<SetStateAction<TakeoverNotice | undefined>>;
  readonly reportViewers: (viewers: readonly ControlHolder[]) => void;
  /** 失联恢复后的自动重附着（SIGO-257）：首次获得注意时别的设备持有就不接管。 */
  readonly recovery?: boolean | undefined;
  /** 恢复门控：新首帧与本次输入权就绪前为 true。 */
  readonly setRecoveryGated?: ((gated: boolean) => void) | undefined;
  /** 此刻的数据流挂载（远程电脑卸下、断线重挂期间没有）。 */
  readonly mount: () => LocalMount | undefined;
  /** core 回报的 PTY 尺寸。 */
  readonly pty: () => TerminalGrid | undefined;
  /** 本地画面此刻的网格。 */
  readonly drawn: () => TerminalGrid | undefined;
  /** 准备中的接管没成：第一屏按现有画面就绪。 */
  readonly reportReady: () => void;
}

const sameGrid = (a: TerminalGrid | undefined, b: TerminalGrid | undefined) =>
  !!a && !!b && a.cols === b.cols && a.rows === b.rows;

export class LocalVtAttention {
  readonly #ports: AttentionPorts;
  #owner: "none" | "self" | "other" = "none";
  #takingId: number | undefined;
  /** 本机最近确实拿到过输入权（别处接手时才挂提示条）。 */
  #held = false;
  /** 等回执的预定尺寸（后台挂载的接管，SIGO-299）。 */
  #presizeId: number | undefined;
  #settlePresize: (() => void) | undefined;
  /** 预定尺寸拿到了本端挂起的租约：之后几何再变照改尺寸（Companion 只认挂起的本端租约）。 */
  #presized = false;
  /** 最近一次按布局请求的 PTY 尺寸：同一尺寸不重复发。 */
  #requested: TerminalGrid | undefined;
  /** 布局引擎上次给的行列（单画布）。 */
  #laidOut: TerminalGrid | undefined;
  /** 获得注意时还接不了管（视图没挂、视口没排好版）：等排好版再接。 */
  #attending = false;
  /** 舞台就地把窗格换到了前台（`onPresented`），React 的可见性还没跟上。 */
  #presented = false;
  /** 被接走时挂了提示条（本端之前持有）：重新获得注意时先撤提示条。 */
  #bannered = false;
  /** 等提示条撤掉、窗格重新排版的那一帧。 */
  #unbanner: number | undefined;
  /** 用户点了它、正等第一屏（SIGO-293）：已按窗格尺寸接管，PTY 跟上且重画收齐才算就绪。 */
  #preparing = false;
  /** 点击兜底：等程序按新尺寸重画完（通道 worker 回 `redrawn`）。 */
  readonly #redraws = new Set<() => void>();
  /** 程序收到 SIGWINCH 会不会重画（通道 worker 按尺寸变化后有没有出字学到的，SIGO-296）；还不知道时为 undefined。 */
  #programRedraws: boolean | undefined;
  /**
   * 恢复门控（SIGO-257）：失联恢复后的自动重附着，新首帧、控制状态与本次输入权都就绪前为 true。
   * 期间首次获得注意沿用接管仲裁：别的设备持有就不接管（只有用户再输入才接管）。
   */
  #recovering: boolean;
  /** 这次挂载已收到过控制状态。 */
  #controlled = false;

  constructor(ports: AttentionPorts) {
    this.#ports = ports;
    this.#recovering = ports.recovery === true;
    if (this.#recovering) ports.setRecoveryGated?.(true);
  }

  /** 恢复门控：画面已出来、控制状态已知、没有接管在途时解除。 */
  #settleRecovery() {
    if (!this.#recovering) return;
    if (!this.#ports.viewer.painted || !this.#controlled || this.#takingId !== undefined) return;
    this.#recovering = false;
    this.#ports.setRecoveryGated?.(false);
  }

  get presented(): boolean {
    return this.#presented;
  }

  /** 本端持有输入权且没有接管在途。 */
  ownsInput(): boolean {
    return this.#owner === "self" && this.#takingId === undefined;
  }

  /** 本端定网格：持有输入权，或接管已发出（画面已按窗格尺寸本地 reflow）。 */
  ownsGrid(): boolean {
    return this.#owner === "self" || this.#takingId !== undefined;
  }

  /** 本端的接管还在等回执。 */
  get taking(): boolean {
    return this.#takingId !== undefined;
  }

  /** 窗格此刻对用户可见（React 可见性，或舞台已就地切过来）。 */
  #shown(): boolean {
    const { viewer, host } = this.#ports;
    return (viewer.visible || this.#presented) && !host()?.closest("[hidden]");
  }

  /** 按窗格算接管的目标行列：布局引擎给的优先，单终端页按视口量。 */
  #target(): TerminalGrid | undefined {
    const container = this.#ports.viewport();
    const view = this.#ports.viewer.terminal;
    return (
      this.#laidOut ?? (container && view ? preferredGrid(container, view) : this.#ports.drawn())
    );
  }

  #take(mount: LocalMount, target: TerminalGrid) {
    this.#takingId = mount.take(target.cols, target.rows);
  }

  #resize(mount: LocalMount | undefined, target: TerminalGrid) {
    this.#requested = target;
    mount?.resize(target.cols, target.rows);
  }

  /** 数据流卸下：接管状态清掉。 */
  reset(): void {
    this.#takingId = undefined;
    this.#owner = "none";
    this.#controlled = false;
    this.#preparing = false;
    this.#presizeId = undefined;
    this.#programRedraws = undefined;
    this.#settlePresize?.();
    this.cancelRedraws();
  }

  dispose(): void {
    if (this.#unbanner !== undefined) cancelAnimationFrame(this.#unbanner);
    this.cancelRedraws();
  }

  cancelRedraws(): void {
    for (const settle of this.#redraws) settle();
    this.#redraws.clear();
  }

  /**
   * 等第一屏期间就按窗格尺寸接管（用户点了它就是获得注意）：程序收到 SIGWINCH 的重画在切过去之前画完，
   * 切过去那一帧就是新尺寸的完整画面。
   */
  prepare(): void {
    this.#preparing = true;
    const mount = this.#ports.mount();
    const target = this.#laidOut;
    if (!mount || !target) return;
    if (this.#owner === "self") {
      if (!sameGrid(this.#ports.pty(), target)) this.#resize(mount, target);
    } else if (this.#takingId === undefined) {
      // 用户点了它就是获得注意：先报可见（后台挂载的接管只预定尺寸，SIGO-299）。
      mount.setVisible(true);
      this.#take(mount, target);
    }
  }

  /** 第一屏到了以后能不能算就绪：准备中时要等 PTY 是窗格尺寸。 */
  settlePrepared(): boolean {
    const target = this.#laidOut;
    if (this.#preparing && target && !sameGrid(this.#ports.pty(), target)) return false;
    this.#preparing = false;
    return true;
  }

  /** 控制状态变了（含接管与预定尺寸的回执）。 */
  control(event: ControlEvent): void {
    this.#owner = event.owner;
    const firstControl = !this.#controlled;
    this.#controlled = true;
    if (event.takeId !== 0 && event.takeId === this.#presizeId) this.#presizeAnswered(event);
    if (event.takeId !== 0 && event.takeId === this.#takingId) this.#takeAnswered(event);
    const { setNotice, viewer, reportViewers } = this.#ports;
    if (this.#owner === "self") {
      this.#held = true;
      this.#presized = false;
      this.#bannered = false;
      setNotice(undefined);
      if (this.#laidOut) this.followLayout(this.#laidOut);
    } else if (this.#owner === "other") {
      setNotice({ holder: event.holder, banner: this.#held });
      this.#bannered = this.#held;
      this.#held = false;
      this.#presized = false;
    }
    if (viewer.visible) reportViewers(event.viewers);
    // 恢复期间第一份控制状态到了：之前留着的获得注意按仲裁兑现。
    if (firstControl && this.#recovering && this.#attending) this.claim(true);
    this.#settleRecovery();
  }

  #presizeAnswered(event: ControlEvent) {
    this.#presizeId = undefined;
    this.#settlePresize?.();
    if (event.take === "taken") this.#presized = true;
    // 没预定成（别的设备持有）：尺寸不会跟上，点击兜底不再等。
    else if (this.#takingId === undefined) this.cancelRedraws();
    // 等回执期间被点开：补上获得注意的接管。
    if (this.#ports.viewer.visible || this.#presented) this.claim(true);
  }

  #takeAnswered(event: ControlEvent) {
    this.#takingId = undefined;
    if (event.take !== "conflict" && event.take !== "unavailable") return;
    this.cancelRedraws();
    this.#ports.setError("Another device just took control. Type again to take control back.");
    // 等第一屏时的接管没成：不再等新尺寸，按现有画面就绪。
    if (this.#preparing) {
      this.#preparing = false;
      this.#ports.reportReady();
    }
  }

  /**
   * 舞台就地切场景（SIGO-290）：窗格换到前台就是获得注意，在点击的同一任务里按布局引擎给的行列接管（本地画面
   * 当场 reflow，不等 PTY）。返回 true 时调用方把视口同步排好、定位到最新。
   */
  presentedChanged(shown: boolean): boolean {
    this.#presented = shown;
    if (!shown) {
      this.#attending = false;
      return false;
    }
    this.#ports.mount()?.setVisible(true);
    this.#ports.viewer.terminal?.setVisible(true);
    this.claim(true);
    return true;
  }

  /** 窗格藏起来：不再在前台，撤掉还没兑现的那次接管。变为可见时由调用方在挂上数据流后 `claim(true)`。 */
  hidden(): void {
    this.#presented = false;
    this.#attending = false;
  }

  /**
   * 布局引擎给出窗格行列（单画布，每次重排）：本机持有输入权时 PTY 当场跟着窗格尺寸。后台标签的终端不跟每次
   * 重排，几何稳定后由舞台预定；别人持有时不动，等获得注意再接管。
   */
  followLayout(next: TerminalGrid): void {
    const first = this.#laidOut === undefined;
    this.#laidOut = next;
    if (first && this.#preparing) this.prepare();
    if (this.#attending) this.claim(true);
    if (!this.ownsInput()) return;
    if (sameGrid(this.#ports.pty(), next)) {
      this.#requested = undefined;
      return;
    }
    if (sameGrid(this.#requested, next)) return;
    this.#resize(this.#ports.mount(), next);
  }

  /**
   * 几何稳定后预定后台终端的 PTY 尺寸（SIGO-299）：本机持有过的（租约挂起）直接改尺寸；没人持有的发后台挂载的
   * 接管。前台的按注意接管；别的设备持有的不抢；PTY 已是这个尺寸的不发。返回 Promise 时等回执。
   */
  presize(target: TerminalGrid): Promise<void> | undefined {
    const mount = this.#ports.mount();
    if (!mount || this.#ports.viewer.visible || this.#presented || this.#owner !== "none")
      return undefined;
    if (this.#takingId !== undefined || this.#presizeId !== undefined) return undefined;
    if (sameGrid(this.#ports.pty(), target)) return undefined;
    if (this.#held || this.#presized) {
      this.#resize(mount, target);
      return undefined;
    }
    this.#presizeId = mount.presize(target.cols, target.rows);
    return new Promise((resolve) => {
      this.#settlePresize = () => {
        this.#settlePresize = undefined;
        resolve();
      };
    });
  }

  /**
   * 点开前的兜底（SIGO-299）：尺寸仍不一致时按布局改尺寸，等程序按新尺寸重画完；上限由调用方给，到时照常切过去。
   */
  prepareRedraw(signal: AbortSignal): Promise<void> | undefined {
    const mount = this.#ports.mount();
    const target = this.#laidOut;
    if (!mount || !target || !this.#ports.viewer.terminal) return undefined;
    // 程序不重画（静态输出）：等不来新画面，当帧切过去，本地 reflow 就是最终画面；尺寸由获得注意的接管去改。
    if (this.#programRedraws === false) return undefined;
    if (sameGrid(this.#ports.pty(), target) && this.#presizeId === undefined) return undefined;
    if (this.#owner === "other") {
      // 别的设备持有：用户点了它就是获得注意（ADR-0016），先报可见再接管；回执前画面在后台按新尺寸重画。
      if (this.#takingId === undefined) this.#takeOnClick(mount, target, signal);
    } else if (this.#presizeId === undefined) void this.presize(target);
    mount.redraw(target.cols, target.rows);
    return new Promise<void>((resolve) => {
      const settle = () => {
        this.#redraws.delete(settle);
        resolve();
      };
      this.#redraws.add(settle);
      signal.addEventListener("abort", settle, { once: true });
    });
  }

  /** 通道 worker 学到程序收到 SIGWINCH 会不会重画（SIGO-296）。 */
  programRedraws(redraws: boolean): void {
    this.#programRedraws = redraws;
  }

  #takeOnClick(mount: LocalMount, target: TerminalGrid, signal: AbortSignal) {
    mount.setVisible(true);
    this.#take(mount, target);
    signal.addEventListener(
      "abort",
      () => {
        // 又点了别处、没切过来：撤回可见，租约随之挂起。
        const { viewer } = this.#ports;
        if (!viewer.visible && !this.#presented && this.#ports.mount() === mount)
          mount.setVisible(false);
      },
      { once: true },
    );
  }

  /** 按本端尺寸接管（ADR-0016）：窗格可见、页面有注意力、画面已出来；不等回执。 */
  claim(force = false): void {
    if (!this.#shown() || !hasAttention()) {
      this.#attending = false;
      this.#settleRecovery();
      return;
    }
    if (this.#takingId !== undefined) return;
    if (this.#recovering) {
      // 恢复期间先等第一份控制状态；别的设备持有时不抢（SIGO-257），用户再输入才接管。
      if (!this.#controlled) {
        if (force) this.#attending = true;
        return;
      }
      if (this.#owner === "other") {
        this.#attending = false;
        this.#settleRecovery();
        return;
      }
    }
    if (this.#unbanner !== undefined) {
      // 正等提示条撤掉：这期间的尺寸变化不按旧高度接管。
      if (force) this.#attending = true;
      return;
    }
    if (force && this.#owner === "other" && this.#bannered) {
      this.#dropBanner();
      return;
    }
    const container = this.#ports.viewport();
    const view = this.#ports.viewer.terminal;
    const width = view?.cellSize.width;
    if (!container || !view || !width || container.clientWidth < 16 + 4 * width) {
      // 视图或视口还没就绪：这次获得注意留到排好版再接管。
      if (force) this.#attending = true;
      return;
    }
    this.#attending = false;
    this.#claimGrid(force, this.#laidOut ?? preferredGrid(container, view));
    this.#settleRecovery();
  }

  #claimGrid(force: boolean, target: TerminalGrid) {
    const mount = this.#ports.mount();
    if (this.#owner === "self") {
      // 已持有输入权：窗格变了（或重新获得注意）就按本端尺寸改 PTY（外部客户端可能改走过尺寸）。
      const differs = !sameGrid(target, this.#ports.pty());
      if (force || (differs && !sameGrid(this.#requested, target))) this.#resize(mount, target);
      return;
    }
    // 别人持有或无人持有：只在获得注意时接管；后台挂着、窗格尺寸变化、别处接手都不算（ADR-0016）。
    if (force && mount) this.#take(mount, target);
  }

  /** 窗格尺寸变了（ResizeObserver）：只有挂着的那次获得注意会因此接管。 */
  resized(): void {
    this.claim(this.#attending);
  }

  /**
   * 被接走的一端重新获得注意：提示条还挂着时窗格偏矮，先撤提示条，等它从页面上撤掉（最多几帧）、按撤掉后的窗格
   * 重排，再接管一次到位（程序只收到一次 SIGWINCH）。
   */
  #dropBanner() {
    this.#bannered = false;
    this.#attending = true;
    this.#ports.setNotice(undefined);
    let frames = 0;
    const settle = () => {
      frames += 1;
      // 提示条在窗格卡片里、终端视图外面：按窗格（单终端页按终端视图）找。
      const viewport = this.#ports.viewport();
      const pane = viewport?.closest("[data-layout-pane]") ?? viewport?.closest(".terminal-view");
      if (pane?.querySelector('[data-slot="pane-takeover"]') && frames < BANNER_WAIT_FRAMES) {
        this.#unbanner = requestAnimationFrame(settle);
        return;
      }
      this.#unbanner = undefined;
      // 舞台重排给出新行列（followLayout 在 attending 时接管）；没有舞台的单终端页按视口量。
      this.#ports.stage?.relayout();
      if (this.#attending) this.claim(true);
    };
    this.#unbanner = requestAnimationFrame(settle);
  }

  /** 没有输入权时先接管（接管 + RESIZE 一条记录）；之后的输入与图片在通道 worker 里排到回执之后。 */
  takeForInput(): void {
    const mount = this.#ports.mount();
    if (this.ownsInput() || this.#takingId !== undefined || !mount) return;
    const target = this.#target();
    if (target) this.#take(mount, target);
  }

  /**
   * 输入因代次过期或未持有被拒（SIGO-300）：那是用户有意的输入，按 ADR-0016 重新接管，worker 在回执后按原顺序重发。
   * 窗格已不可见（切走了）时不为它抢输入权：丢弃并提示没发出。
   */
  retake(): void {
    const mount = this.#ports.mount();
    if (!mount || this.#takingId !== undefined) return;
    const target = this.#target();
    if (!this.#shown() || !target) {
      mount.dropUnsent();
      return;
    }
    // 获得注意的接管先报可见（不可见挂载上的接管只预定尺寸、不收输入，SIGO-299）。
    mount.setVisible(true);
    this.#take(mount, target);
  }

  canRedraw(): boolean {
    return this.#ports.viewer.visible && this.ownsInput() && !!this.#ports.pty();
  }

  /** 尺寸不变时内核不发 SIGWINCH：行数临时减一，稍后改回，程序两次读到尺寸变化后整屏重画。 */
  redraw(): boolean {
    const current = this.#ports.pty();
    const mount = this.#ports.mount();
    if (!this.canRedraw() || !current || !mount) return false;
    const shrunk = {
      cols: current.cols,
      rows: current.rows > 1 ? current.rows - 1 : current.rows + 1,
    };
    this.#resize(mount, shrunk);
    setTimeout(() => {
      // 等待期间窗格改了目标尺寸（已按新尺寸发过）或连接结束，就不再改回。
      const now = this.#ports.mount();
      if (this.#ports.signal.aborted || this.#requested !== shrunk || !now) return;
      this.#resize(now, current);
    }, REDRAW_RESTORE_MS);
    return true;
  }
}
