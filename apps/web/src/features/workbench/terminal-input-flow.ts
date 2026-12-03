// 终端输入与接管（SIGO-180 / SIGO-186）：输入经 Host 端口排队、隐式接管、409 提示、获得注意时按本端尺寸
// 接管；也处理 Control 事件对提示与本地持有状态的影射。视图与连接的装配在 terminal-session.ts。
import type { TerminalControlEvent } from "@sigo/terminals/contract";
import { MAX_TERMINAL_INPUT_BYTES } from "@sigo/terminals/contract";
import { HTTPError } from "ky";
import type { Dispatch, SetStateAction } from "react";

import { latencyTracer } from "../dev-hud/dev-hud-runtime.ts";
import { noteTerminalActivity, takeTerminalControl } from "../environment/environment-api.ts";
import type { HostInput, HostInputEvent } from "./host-control.ts";
import { notePortInput } from "./host-terminal.ts";
import { undeliveredKey } from "./pane-status.ts";
import {
  hasAttention,
  preferredGrid,
  sameHolder,
  writable,
  type CommandResult,
  type QueuedPaste,
  type TakeoverNotice,
  type ViewerConnection,
} from "./terminal-session-types.ts";
import { takeoverFailureMessage } from "./terminal-takeover.ts";

/**
 * 重绘时缩一行后隔多久改回。连着发两次尺寸，程序常常只收到一次合并的 SIGWINCH、读到的仍是原尺寸；
 * Node 程序（Claude Code 等）尺寸没变就不发 resize 事件，不会重画。留出时间让程序先读到中间尺寸。
 */
export const REDRAW_RESTORE_MS = 100;

export interface InputFlowPorts {
  readonly viewport: () => HTMLDivElement | null;
  /** 画面容器；用 `[hidden]` 判断整个窗格是否藏起来了。 */
  readonly panel: () => HTMLDivElement | null;
  readonly visible: () => boolean;
  readonly setError: Dispatch<SetStateAction<string>>;
  readonly setUndelivered: Dispatch<SetStateAction<string | undefined>>;
  readonly setNotice: Dispatch<SetStateAction<TakeoverNotice | undefined>>;
  /** 通知窗格当前是否仍处于恢复门控（等待新首帧与本次输入权就绪）。 */
  readonly setRecoveryGated?: ((gated: boolean) => void) | undefined;
  /** 把「此刻谁开着这个终端」报给工作台（在场投影，SIGO-115）。 */
  readonly syncControl: (viewer: ViewerConnection) => void;
}

function hasPendingPress(viewer: ViewerConnection, code: string): boolean {
  const previous = viewer.pendingInput.findLast(
    ({ event }) => event?.key?.code === code && event.key.action !== "repeat",
  );
  return previous?.event?.key?.action === "press";
}

/**
 * core 失联恢复期间的输入门控（SIGO-257）：
 * 在新代次首帧渲染完成（`viewer.painted`）且本次输入权就绪前，禁止任何输入越过门控发往 PTY。
 */
export function isRecoveryInputBlocked(viewer: ViewerConnection): boolean {
  if (!viewer.recoveryGate) return false;
  if (!viewer.painted || !viewer.control) return true;
  if (viewer.control.owner === "other") return false;
  return !(viewer.receipt && viewer.host?.confirmed && writable(viewer));
}

export class InputFlow {
  readonly #ports: InputFlowPorts;
  #retryScene:
    | { generation: string; input: NonNullable<ViewerConnection["sceneInput"]> }
    | undefined;

  constructor(ports: InputFlowPorts) {
    this.#ports = ports;
  }

  /**
   * 持有输入权时按视口重发尺寸。`force`：同样的尺寸也再发一次。外部客户端（Herdr app、`hc attach`）
   * 改了 PTY 尺寸时本机的租约还在、目标尺寸没变，不重发就拿不回来。
   */
  resize(viewer: ViewerConnection, element: HTMLElement, force = false): void {
    if (
      viewer.canClaim?.() === false ||
      !viewer.visible ||
      !viewer.terminal ||
      !writable(viewer) ||
      !element.clientWidth
    )
      return;
    const grid = preferredGrid(element, viewer.terminal);
    if (!force && grid.cols === viewer.targetGrid?.cols && grid.rows === viewer.targetGrid.rows)
      return;
    viewer.targetGrid = grid;
    viewer.host?.resize(grid);
  }

  /**
   * 重绘：持有输入权时把 PTY 行数临时减一，[`REDRAW_RESTORE_MS`] 后改回，程序两次读到尺寸变化后整屏重画。
   * 尺寸不变时内核不发 SIGWINCH，所以不能只重发同一尺寸。返回 false 表示这次没发。
   * 等待期间窗格改了目标尺寸（已按新尺寸发过）或连接结束，就不再改回。
   */
  redraw(viewer: ViewerConnection): boolean {
    const grid = viewer.targetGrid;
    if (!grid || !this.canRedraw(viewer) || !viewer.host) return false;
    viewer.host.resize({ cols: grid.cols, rows: grid.rows > 1 ? grid.rows - 1 : grid.rows + 1 });
    setTimeout(() => {
      if (viewer.signal.aborted || viewer.targetGrid !== grid) return;
      viewer.host?.resize(grid);
    }, REDRAW_RESTORE_MS);
    return true;
  }

  canRedraw(viewer: ViewerConnection): boolean {
    return viewer.visible && viewer.targetGrid !== undefined && writable(viewer);
  }

  /** 隐式接管（SIGO-180）：先让 Host 按本页尺寸接管，排队的输入紧跟着上同一条端口。 */
  async acquire(viewer: ViewerConnection): Promise<void> {
    const link = viewer.host;
    if (!link) return;
    return this.#acquireHostInput(viewer, link);
  }

  /** Host 路径上送一段输入；持有回执时顺带（节流）让 Companion 记一笔「经 Sigo 输入」。 */
  send(
    viewer: ViewerConnection,
    link: HostInput,
    value: string,
    trace?: number,
    event?: HostInputEvent,
    paste?: QueuedPaste,
  ) {
    if (event?.key?.action === "release") {
      link.sendEvent(event, value);
      return;
    }
    // 语义化按键 / 鼠标（SIGO-186）由 Host 编码，渲染端不知道字节数，计一次输入、0 字节。
    if (paste && paste.currentMode() !== paste.mode) {
      this.#ports.setError("未能粘贴。终端粘贴模式已变化，请重试。");
      return;
    }
    const bytes = event
      ? (link.sendEvent(event, value, trace), 0)
      : link.send(value, trace, paste?.mode);
    if (!event && !bytes) return;
    notePortInput(bytes);
    const { control, receipt } = viewer;
    if (control && receipt && link.activityDue(performance.now()))
      void noteTerminalActivity(viewer.client, { ...control, ...receipt }, viewer.signal).catch(
        () => undefined,
      );
  }

  /** 新代次首帧与本次输入权就绪后解除恢复门控；若有待确认的恢复期输入则一并送出。 */
  settleRecoveryGate(viewer: ViewerConnection): void {
    if (viewer.recoveryGate && !isRecoveryInputBlocked(viewer)) {
      viewer.recoveryGate = false;
      this.#ports.setRecoveryGated?.(false);
      const deferred = viewer.pendingRecoveryInput?.splice(0);
      const link = viewer.host;
      if (deferred?.length && link?.canWrite()) {
        for (const { value, trace, event, paste } of deferred) {
          this.send(viewer, link, value, trace, event, paste);
        }
      }
    }
  }

  /**
   * 获得注意：按本端尺寸接管；已持有输入权时重发尺寸，把外部客户端改走的尺寸拿回来。
   * 后台保留的视图（窗格不可见，ADR-0015）不接管；自动恢复附着时若另一设备正持有输入权，不抢权（SIGO-257）。
   */
  claim(viewer: ViewerConnection, options?: { autoRecovery?: boolean }): void {
    const { viewport, panel } = this.#ports;
    const element = viewport();
    if (
      viewer.canClaim?.() === false ||
      !element ||
      !viewer.visible ||
      panel()?.closest("[hidden]") ||
      !viewer.painted ||
      !viewer.control ||
      !hasAttention()
    )
      return;
    if (options?.autoRecovery && viewer.control.owner === "other") {
      this.settleRecoveryGate(viewer);
      return;
    }
    if (writable(viewer)) return this.resize(viewer, element, true);
    // 视口还没排好版（刚进入查看态、窄到放不下几格）：按它接管会把 PTY 改成 2×2，等下一次尺寸变化再接管。
    const { width, height } = viewer.terminal?.cellSize ?? { width: 0, height: 0 };
    if (!width || element.clientWidth < 16 + 4 * width || element.clientHeight < 16 + 2 * height) {
      // 逐帧再看（最多约一秒），排好版就接管；仍放不下就等下一次尺寸变化。
      viewer.attendOnResize = true;
      const retries = (viewer.attendRetries ?? 0) + 1;
      viewer.attendRetries = retries;
      if (retries <= 60)
        requestAnimationFrame(() => {
          if (!viewer.signal.aborted && viewer.attendOnResize) this.claim(viewer);
        });
      return;
    }
    void this.acquire(viewer);
  }

  /** 送达结果：没送达的可见输入写进接管提示；已被接管时不再另弹错误。 */
  report(viewer: ViewerConnection, result: CommandResult, value?: string): void {
    const { setError, setUndelivered } = this.#ports;
    if (result === "accepted") {
      setUndelivered(undefined);
      return;
    }
    if (result === "unknown") {
      setError("输入结果未知，请先核对终端。");
      return;
    }
    const key = value === undefined ? undefined : undeliveredKey(value);
    if (key) setUndelivered(key);
    if (viewer.client.target.via !== "relay" && viewer.control?.owner === "other") return;
    if (!viewer.signal.aborted) setError((current) => current || "输入没有发出。");
  }

  /**
   * 视图送来的一段输入：能直接写就写，否则排队并隐式接管。松开跟随原按下，不发起接管。
   */
  sendRaw(
    viewer: ViewerConnection,
    value: string,
    keyAt?: number,
    event?: HostInputEvent,
    paste?: QueuedPaste,
  ): void {
    const { visible, panel, setError, setUndelivered, setNotice } = this.#ports;
    const key = event?.key;
    if (event?.key?.action === "release") {
      if (viewer.signal.aborted) return;
      const host = viewer.host;
      // 松开的归属在 Host 当前写入通道校验；场景锁只拦截新输入。
      if (host?.canWrite()) {
        host.sendEvent(event, value);
      } else if (
        viewer.visible &&
        visible() &&
        viewer.inputMode?.() !== "blocked" &&
        hasPendingPress(viewer, event.key.code)
      ) {
        viewer.pendingInput.push({ value, event });
      }
      return;
    }
    if (
      viewer.inputMode?.() === "blocked" ||
      !visible() ||
      !viewer.visible ||
      panel()?.closest("[hidden]")
    )
      return;
    const recoveryBlocked = isRecoveryInputBlocked(viewer);
    if (recoveryBlocked) {
      // 首帧或控制流尚未就绪时严格拦截，不排队也不发起接管。
      if (!viewer.painted || !viewer.control) return;
      // 首帧与控制流已就绪但首次自动接管失败导致 recoveryGate 仍未解除时，
      // 允许用户主动按键触发接管重试，但严格等取权确认解除门控后再送出输入，避免死锁。
      const repeat = key?.action === "repeat";
      if (repeat) return;
      if (!event && new TextEncoder().encode(value).byteLength > MAX_TERMINAL_INPUT_BYTES) {
        setError("输入太长，分几次发。");
        return;
      }
      if (viewer.pendingInput.length >= 64) {
        if (paste) setError("未能粘贴。输入队列已满，请稍后重试。");
        return;
      }
      setNotice(undefined);
      setUndelivered(undefined);
      const trace = keyAt === undefined ? undefined : latencyTracer().begin(viewer, keyAt);
      viewer.pendingInput.push({
        value,
        ...(trace !== undefined && { trace }),
        ...(event && { event }),
        ...(paste && { paste }),
      });
      if (!viewer.taking) void this.acquire(viewer);
      return;
    }
    const host = viewer.host;
    const writer = host?.canWrite() ? host : undefined;
    const repeat = key?.action === "repeat";
    if (repeat && !writer && !hasPendingPress(viewer, key.code)) return;
    if (!event && new TextEncoder().encode(value).byteLength > MAX_TERMINAL_INPUT_BYTES) {
      setError("输入太长，分几次发。");
      return;
    }
    setNotice(undefined);
    setUndelivered(undefined);
    const trace = keyAt === undefined ? undefined : latencyTracer().begin(viewer, keyAt);
    // Host 路径：接管中直接投进端口；否则排队，接管时与「接管」连着发出（不等回执）。
    if (writer) {
      this.send(viewer, writer, value, trace, event, paste);
      return;
    }
    if (viewer.pendingInput.length >= 64) {
      latencyTracer().abandon(trace);
      if (paste) setError("未能粘贴。输入队列已满，请稍后重试。");
      return;
    }
    viewer.pendingInput.push({
      value,
      ...(trace !== undefined && { trace }),
      ...(event && { event }),
      ...(paste && { paste }),
    });
    if (!repeat) void this.acquire(viewer);
  }

  /** 控制事件：提示谁刚输入过、放开 Host 通道、清掉作废的回执，并按可见序号决定是否接管；拒绝旧代次消息。 */
  applyControl(
    viewer: ViewerConnection,
    event: TerminalControlEvent,
    expectedGeneration?: number,
  ): void {
    const { setError, setNotice, setUndelivered, syncControl } = this.#ports;
    if (expectedGeneration !== undefined && viewer.sessionGeneration !== expectedGeneration) return;
    if ((event.visibilityRevision ?? 0) < viewer.visibilityRevision) return;
    const previous = viewer.control;
    const hadInput = viewer.inputHeld === true || previous?.owner === "self" || !!viewer.receipt;
    const changed =
      event.owner === "other" &&
      previous !== undefined &&
      (previous.owner !== "other" ||
        previous.generation !== event.generation ||
        !sameHolder(previous.holder, event.holder));
    viewer.control = event;
    // Host 路径：本机不再持有（别处接管、租约被收回）就放开 Host 的通道（SIGO-180）。
    viewer.host?.onControl(event);
    viewer.confirmViewport?.();
    if (event.owner === "self") viewer.inputHeld = true;
    if (changed) {
      viewer.attendOnResize = false;
      viewer.attendRetries = 0;
      viewer.cancelClipboard?.();
      viewer.sceneLost?.();
      viewer.sceneInput?.cancel();
      setNotice({ holder: event.holder, banner: hadInput });
      // 提示条已经说明了，不再叠「输入没有发出」。
      if (hadInput) setError("");
      viewer.inputHeld = false;
    } else if (event.owner !== "other") {
      setNotice(undefined);
      setUndelivered(undefined);
    }
    // 别人持有输入时，本地旧回执已经作废；留着会在下一次提示里误判「本机刚输入过」。
    if (event.owner !== "self") {
      delete viewer.receipt;
      delete viewer.targetGrid;
      if (viewer.pendingRecoveryInput?.length) viewer.pendingRecoveryInput.length = 0;
    }
    syncControl(viewer);
    this.settleRecoveryGate(viewer);
    this.#retryVacantControl(viewer);
    if (viewer.visible && (event.visibilityRevision ?? 0) > (previous?.visibilityRevision ?? 0)) {
      const autoRecovery = Boolean(viewer.recoveryGate || viewer.pendingAutoRecovery);
      delete viewer.pendingAutoRecovery;
      // 切回这个标签、服务端确认了新的可见序号：有排队输入就接管送出，没有也算获得注意（ADR-0016）。
      if (viewer.pendingInput.length) void this.acquire(viewer);
      else this.claim(viewer, { autoRecovery });
    }
  }

  /**
   * Host 路径上的隐式接管（SIGO-180）：先让 Host 按本页尺寸接管，排队的输入紧跟着上同一条端口，Host 按序
   * 写给 core；同时向 Companion 委托接管，由它照常仲裁（代次、在场、收回别处的持有）。Companion 拒绝时放开
   * Host 的通道，PTY 尺寸随之回到持有者那边（core 侧持有者重新接管会改回自己看着的尺寸，ADR-0015/0016）。
   * 被拒时告诉用户这次输入到底有没有写进终端，不诱导重复输入。
   */
  async #acquireHostInput(viewer: ViewerConnection, link: HostInput) {
    const element = this.#ports.viewport();
    const { setError, syncControl } = this.#ports;
    const control = viewer.control;
    if (
      viewer.canClaim?.() === false ||
      viewer.taking ||
      !viewer.visible ||
      !control ||
      (control.visibilityRevision ?? 0) < viewer.visibilityRevision ||
      !viewer.terminal ||
      !element?.clientWidth ||
      viewer.signal.aborted
    )
      return;
    viewer.attendOnResize = false;
    viewer.attendRetries = 0;
    const taking = new AbortController();
    viewer.taking = taking;
    const signal = AbortSignal.any([viewer.signal, taking.signal]);
    const revision = viewer.visibilityRevision;
    const inputRevision = viewer.inputRevision;
    const current = () =>
      !signal.aborted &&
      viewer.visible &&
      viewer.visibilityRevision === revision &&
      viewer.inputRevision === inputRevision &&
      viewer.canClaim?.() !== false;
    const queued = viewer.pendingInput.splice(0);
    const forAttention = !queued.length;
    const deferSendUntilConfirmed = Boolean(viewer.recoveryGate);
    if (!forAttention) setError("");
    const grid = preferredGrid(element, viewer.terminal);
    const relay = viewer.client.target.via === "relay";
    const screen = relay
      ? link.takeScreen(
          grid,
          {
            streamId: control.streamId,
            generation: control.generation,
            visibilityRevision: control.visibilityRevision ?? 0,
          },
          signal,
        )
      : undefined;
    if (!relay) link.take(grid, control.generation);
    viewer.targetGrid = grid;
    const sentBefore = link.sent;
    if (!deferSendUntilConfirmed) {
      for (const { value, trace, event, paste } of queued)
        this.send(viewer, link, value, trace, event, paste);
    }
    try {
      const receipt = screen
        ? await screen.then((result) => (result?.status === 200 ? result : undefined))
        : await takeTerminalControl(viewer.client, control, grid, signal, { delegated: true });
      if (!receipt) return;
      if (!current() || !link.attached) return;
      viewer.receipt = receipt;
      viewer.confirmViewport?.();
      viewer.inputHeld = true;
      if (deferSendUntilConfirmed && queued.length > 0) {
        viewer.pendingRecoveryInput = [...(viewer.pendingRecoveryInput ?? []), ...queued];
      }
      this.settleRecoveryGate(viewer);
      // 若此时已非恢复门控（如早先已被 settle），兜底发出尚未发送的队列。
      if (deferSendUntilConfirmed && !viewer.recoveryGate && viewer.pendingRecoveryInput?.length) {
        const rest = viewer.pendingRecoveryInput.splice(0);
        if (link.canWrite()) {
          for (const { value, trace, event, paste } of rest) {
            this.send(viewer, link, value, trace, event, paste);
          }
        }
      }
      if (viewer.visible && viewer.visibilityRevision === revision) syncControl(viewer);
    } catch (error) {
      if (!current()) return;
      link.release();
      if (viewer.targetGrid === grid) delete viewer.targetGrid;
      if (viewer.pendingRecoveryInput?.length) viewer.pendingRecoveryInput.length = 0;
      // 同一终端从旧槽换到新槽时，旧槽释放也会推进代次。等到新的无人持有回执，再为同一张票接管。
      if (
        forAttention &&
        viewer.sceneInput &&
        viewer.control?.owner === "none" &&
        error instanceof HTTPError &&
        error.response.status === 409
      ) {
        this.#retryScene = { generation: control.generation, input: viewer.sceneInput };
        return;
      }
      viewer.sceneLost?.();
      // 获得注意的那次接管失败不提示，除非期间用户已经输入过。
      if (forAttention && link.sent === sentBefore) return;
      setError(
        takeoverFailureMessage(
          error instanceof HTTPError && error.response.status === 409,
          viewer.takesBeforeArbitration,
        ),
      );
    } finally {
      if (viewer.taking === taking) {
        delete viewer.taking;
        this.#retryVacantControl(viewer);
        if (viewer.visible && viewer.pendingInput.length) void this.acquire(viewer);
      }
    }
  }

  #retryVacantControl(viewer: ViewerConnection) {
    const retry = this.#retryScene;
    const current = viewer.control;
    if (!retry || !current || viewer.taking || current.generation === retry.generation) return;
    this.#retryScene = undefined;
    if (viewer.sceneInput === retry.input && current.owner === "none") this.claim(viewer);
  }
}
