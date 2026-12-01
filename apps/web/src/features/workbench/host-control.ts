import type {
  TerminalControlState,
  TerminalKeyEvent,
  TerminalMouseEvent,
} from "@sigo/terminal-host/client";
import type { TerminalSubscription } from "@sigo/terminal-host/client";
import type { TerminalPasteMode } from "@sigo/terminal-view";
import {
  MAX_TERMINAL_INPUT_BYTES,
  type TerminalControlEvent,
  type TerminalGrid,
} from "@sigo/terminals/contract";

import type { LatencyTracer } from "../dev-hud/latency-trace.ts";
import type { LocalEcho } from "./local-echo.ts";

// 终端 Host 路径上的输入与接管（SIGO-180，ADR-0017「输入与接管走端口」）：按键、粘贴、尺寸经订阅的那条
// MessagePort 直达 Host，Host 在同一条 core 连接上写。接管判断仍在工作台（terminal-observer），这里只记
// Host 一侧通道的状态、按序号对上每段输入的结果，并决定 Companion 的控制事件何时意味着要放开。

/** 语义化输入（SIGO-186）：按键或鼠标事件，由 Host 按终端此刻的模式编码成字节。 */
export type HostInputEvent =
  | { readonly key: TerminalKeyEvent; readonly mouse?: undefined }
  | { readonly mouse: TerminalMouseEvent; readonly key?: undefined };

/** 一段输入的结果：已写进 core、没发出。已写出但结果未知的不重放（Host 不会报）。 */
export interface HostInputReport {
  accepted(value: string): void;
  unsent(value: string): void;
  pasteFailed?(result: "unsent" | "unknown" | "unsupported"): void;
  controlLost(): void;
}

/** 写进 core 前的一段输入：原文（没送达时写进提示）与按键延迟追踪 ID。 */
interface SentInput {
  value: string;
  trace: number | undefined;
  pasteReceipt?: ReturnType<typeof setTimeout>;
}

/** 两次「经 Sigo 输入」记录之间至少隔这么久（Inbox 的「谁处理了」只要大致时间）。 */
const ACTIVITY_INTERVAL_MS = 1000;
const PASTE_RECEIPT_TIMEOUT_MS = 10_000;

export class HostInput {
  /** 已发 `take`、未放开：Host 的 active 通道开着或正在建立，可以直接写。 */
  attached = false;
  /** 窗格隐藏（ADR-0015）：通道留着维持 PTY 尺寸，但不再写输入，回到前台要重新接管。 */
  suspended = false;
  /** Host 实际确认 active，供整窗交接确认目标可操作。 */
  confirmed = false;
  /** 接管那一刻的控制代次：之前代次的控制事件已过时，不据此放开。 */
  #takenAt: string | undefined;
  readonly #inputs = new Map<number, SentInput>();
  #activityAt = Number.NEGATIVE_INFINITY;
  /** 终端此刻有没有焦点（SIGO-193 焦点上报）：接管时据此补报一次。 */
  #focused = false;

  readonly #subscription: TerminalSubscription;
  readonly #tracer: LatencyTracer;
  readonly #report: HostInputReport;
  readonly #encoder = new TextEncoder();
  /** 本地预测回显（SIGO-191）：远程与桌面同一处挂；桌面往返低，预测自己不开。 */
  readonly #echo: LocalEcho | undefined;

  constructor(
    subscription: TerminalSubscription,
    tracer: LatencyTracer,
    report: HostInputReport,
    echo?: LocalEcho,
  ) {
    this.#subscription = subscription;
    this.#tracer = tracer;
    this.#report = report;
    this.#echo = echo;
  }

  /** 能直接写：通道开着且窗格没隐藏。 */
  canWrite(): boolean {
    return this.attached && !this.suspended;
  }

  /**
   * 接管：Host 以 `grid` attach active 通道（已开着时只改尺寸）。紧跟着的 `send` 在同一条端口上排在它后面，
   * Host 按序写，所以不等任何回执。`generation` 是此刻控制事件的代次。
   */
  take(grid: TerminalGrid, generation: string): void {
    // 已存活的 Host 通道再次 take 只改尺寸，不会重发 active。关闭或释放通道时再清确认。
    this.#subscription.take(grid);
    this.attached = true;
    this.suspended = false;
    this.#takenAt = generation;
    // 焦点上报（SIGO-193）：程序只在焦点变化时收到 CSI I / O；接管时窗格已有焦点就紧跟着报一次。
    if (this.#focused) this.#subscription.focus(true);
  }

  /**
   * 终端得到 / 失去焦点（SIGO-193）：能写时报给 Host（core 只在程序开了 DEC 1004 时转成 CSI I / O）；
   * 不能写时只记下，接管时补报。
   */
  setFocus(focused: boolean): void {
    this.#focused = focused;
    if (this.canWrite()) this.#subscription.focus(focused);
  }

  /** 已投进端口的输入段数（接管失败时据此判断期间用户是否输入过）。 */
  sent = 0;

  /** 送一段输入，返回投进端口的字节数；超出单次上限时不发并返回 0。`trace` 是按键延迟追踪 ID。 */
  send(value: string, trace?: number, paste?: TerminalPasteMode): number {
    const bytes = this.#encoder.encode(value);
    if (!bytes.length || bytes.length > MAX_TERMINAL_INPUT_BYTES) {
      this.#tracer.abandon(trace);
      return 0;
    }
    this.#tracer.mark(trace, "send", performance.now());
    const seq = paste
      ? this.#subscription.guardedPaste?.(bytes, paste === "bracketed")
      : this.#subscription.input(bytes);
    if (seq === undefined) {
      this.#tracer.abandon(trace);
      this.#report.pasteFailed?.("unsupported");
      return 0;
    }
    const input: SentInput = { value: paste ? "" : value, trace };
    if (paste)
      input.pasteReceipt = setTimeout(() => this.#unknownPaste(seq), PASTE_RECEIPT_TIMEOUT_MS);
    this.#inputs.set(seq, input);
    this.#echo?.interrupt(seq);
    this.sent++;
    return bytes.length;
  }

  /**
   * 送一次语义化按键或鼠标事件（SIGO-186），由 Host 编码；`value` 是这次按键打出的字（没送达时写进提示）。
   * 不产生输出的事件 Host 也报已写入。
   */
  sendEvent(event: HostInputEvent, value: string, trace?: number): void {
    if (event.key?.action === "release") {
      this.#subscription.key(event.key);
      return;
    }
    this.#tracer.mark(trace, "send", performance.now());
    const seq = event.key
      ? this.#subscription.key(event.key)
      : this.#subscription.mouse(event.mouse);
    this.#inputs.set(seq, { value, trace });
    if (event.key?.legacyEdit) this.#echo?.interrupt(seq);
    else if (event.key) this.#echo?.key(event.key, seq);
    else if (event.mouse.action === "press") this.#echo?.interrupt(seq);
    this.sent++;
  }

  /** 接管中改 PTY 尺寸。 */
  resize(grid: TerminalGrid): void {
    if (this.canWrite()) this.#subscription.resize(grid);
  }

  /** 放开：关掉 Host 的 active 通道（别处接管、接管被拒）。 */
  release(): void {
    if (!this.attached) return;
    this.#forgetControl();
    this.#subscription.release();
  }

  /** 离开场景时取消尚未确认的 attach，避免它迟到后写旧队列。 */
  releaseUnconfirmed(): void {
    if (!this.confirmed) this.release();
  }

  /** 窗格隐藏：仅保留已确认的通道，暂停写入。关闭未确认通道也不会重置 PTY 尺寸。 */
  suspend(): void {
    this.releaseUnconfirmed();
    if (this.attached) this.suspended = true;
  }

  /**
   * Companion 推来新的控制事件：本机不再持有（别处接管，或租约被收回）就放开 Host 的通道。
   * 接管之前代次的事件已过时；隐藏时 Companion 挂起租约给出的「无人操作」不放开（留着维持尺寸）。
   */
  onControl(event: TerminalControlEvent): void {
    if (!this.attached || event.owner === "self" || event.generation === this.#takenAt) return;
    if (event.owner === "none" && this.suspended) return;
    this.release();
  }

  /** Host 报接管通道的变化：被拒或断了就不再算接管中。 */
  onHostControl(state: TerminalControlState): void {
    if (state === "active") this.confirmed = this.attached;
    else this.#forgetControl();
  }

  #forgetControl(): void {
    const wasAttached = this.attached;
    this.attached = false;
    this.confirmed = false;
    this.suspended = false;
    if (wasAttached) this.#report.controlLost();
  }

  /** `seq` 已写进 core；`at` 是 Host 的墙钟毫秒，换到本页时基作为 `core` 点位。 */
  onWritten(seq: number, at: number): void {
    this.#echo?.written(seq);
    const input = this.#take(seq);
    if (!input) return;
    this.#tracer.settleCore(input.trace, at - performance.timeOrigin);
    this.#report.accepted(input.value);
  }

  /** `seq` 没有发出。 */
  onUnsent(seq: number): void {
    this.#echo?.unsent(seq);
    const input = this.#take(seq);
    if (!input) return;
    this.#tracer.abandon(input.trace);
    if (input.pasteReceipt !== undefined) this.#report.pasteFailed?.("unsent");
    else this.#report.unsent(input.value);
  }

  /** 订阅结束时，已投进端口且没有回执的粘贴结果未知。 */
  settleUnconfirmedPastes(): void {
    for (const [seq, input] of this.#inputs) {
      if (input.pasteReceipt !== undefined) this.#unknownPaste(seq);
    }
  }

  #unknownPaste(seq: number): void {
    const input = this.#take(seq);
    if (!input) return;
    this.#tracer.abandon(input.trace);
    this.#report.pasteFailed?.("unknown");
  }

  /** 镜像应用了一份屏幕帧（在视图重画之前调）：预测回显据此确认或撤回。 */
  onScreenFrame(): void {
    this.#echo?.frame();
  }

  /** 网格尺寸变了：已画的预测位置作废。 */
  onScreenResize(): void {
    this.#echo?.reset();
  }

  /** 该不该给 Companion 报一次「经 Sigo 输入」（节流）；该报时记下时间。 */
  activityDue(now: number): boolean {
    if (now - this.#activityAt < ACTIVITY_INTERVAL_MS) return false;
    this.#activityAt = now;
    return true;
  }

  #take(seq: number) {
    const input = this.#inputs.get(seq);
    this.#inputs.delete(seq);
    if (input?.pasteReceipt !== undefined) clearTimeout(input.pasteReceipt);
    return input;
  }
}
