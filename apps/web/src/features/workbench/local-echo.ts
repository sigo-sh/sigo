import { TERMINAL_KEY_MODS, type TerminalKeyEvent } from "@sigo/terminal-host/client";
import type { ExternalTerminalModel, TerminalPrediction } from "@sigo/terminal-view";

// 本地预测回显（SIGO-191，参照 mosh 的预测与确认）：经中继打字时，可打印的按键先以预测样式画在光标处，
// 等程序真正回显后撤下（同一帧里真实格子接上，不闪）；猜错就整批撤回。
//
// - 只在高延迟时启用：往返（按键投进端口 → 收到 Host 的 written 回执，渲染端同一时钟）平滑值高过 30ms
//   才开始预测，低于 20ms 停（与 mosh 的阈值相同）。桌面本机往返约 1ms，永远不开。
// - 「轮」（epoch）：回车、方向键、Ctrl 组合等预测不了的键开启新的一轮。新一轮的预测先是试探，不画；
//   其中有一个被程序回显确认后，这一轮的预测才画出来。密码提示（关了回显）、vim 普通模式这类不回显的
//   场景因此永远停在试探，什么都不画。
// - 只在 Host 报 written 之后才拿屏幕核对（回执与差分帧走同一条有序通道，之后的帧才可能带着回显）：
//   格子上是预测的字 → 确认；光标已经越过它（换行或右移过去）还不是 → 猜错，整批撤回、开新一轮；
//   written 之后过了宽限期仍没回显 → 同样撤回。

/** 预测要读的屏幕（主线程镜像）。 */
export type LocalEchoScreen = Pick<
  ExternalTerminalModel,
  "getCursor" | "getDimensions" | "getLine" | "getGraphemeString"
>;

export interface LocalEchoOptions {
  now: () => number;
  setTimer: (run: () => void, ms: number) => unknown;
  clearTimer: (handle: unknown) => void;
  /** 画出来的预测变了（含撤空为 null）。 */
  onChange: (prediction: TerminalPrediction | null) => void;
}

/** 平滑往返高过它开始预测、低于 LOW 停（毫秒，mosh 的 SRTT_TRIGGER_HIGH / LOW）。 */
export const LOCAL_ECHO_RTT_HIGH_MS = 30;
export const LOCAL_ECHO_RTT_LOW_MS = 20;
/** written 回执之后等程序回显的宽限（毫秒）；往返更长时放宽到两个往返。 */
export const LOCAL_ECHO_GRACE_MS = 500;
/** 往返平滑系数（RFC 6298 的 1/8）。 */
const RTT_GAIN = 1 / 8;
/** 修饰键本身按下不打字，也不打断预测。 */
const MODIFIER_CODE = /^(Shift|Control|Alt|Meta|OS|CapsLock|NumLock|Fn)/u;
const CHORD_MODS = TERMINAL_KEY_MODS.ctrl | TERMINAL_KEY_MODS.alt | TERMINAL_KEY_MODS.super;

interface Prediction {
  readonly seq: number;
  readonly epoch: number;
  readonly col: number;
  readonly row: number;
  readonly text: string;
  /** 收到 written 回执的时刻；之前不拿屏幕核对。 */
  writtenAt: number | undefined;
}

/** 单个窄字符的可打印文字（控制字符、组合附加符、宽字符与多码点字素不预测）。 */
function predictable(text: string | undefined): text is string {
  if (!text) return false;
  const point = text.codePointAt(0) ?? 0;
  // 恰好一个码点（BMP 内一个 UTF-16 单元；更高平面的都是宽字符或表情，下面也会排除）。
  if (text.length !== 1) return false;
  if (point < 0x20 || (point >= 0x7f && point < 0xa0)) return false;
  if (point >= 0x300 && point < 0x370) return false;
  // 0x1100 起是谚文字母与东亚宽字符的常见起点：宽度判断不在渲染端做，一律不预测。
  return point < 0x1100;
}

export class LocalEcho {
  readonly #screen: LocalEchoScreen;
  readonly #options: LocalEchoOptions;
  #predictions: Prediction[] = [];
  /** 按键序号 → 投进端口的时刻（量往返用）。 */
  readonly #sentAt = new Map<number, number>();
  #epoch = 0;
  #confirmedEpoch = -1;
  #rtt: number | undefined;
  #enabled = false;
  #timer: unknown;
  #shownKey = "";

  constructor(screen: LocalEchoScreen, options: LocalEchoOptions) {
    this.#screen = screen;
    this.#options = options;
  }

  /** 是否处在预测状态（平滑往返高于阈值）。 */
  get enabled(): boolean {
    return this.#enabled;
  }

  /** 平滑往返（毫秒）；还没有样本时 undefined。 */
  get rttMs(): number | undefined {
    return this.#rtt;
  }

  /** 一次语义化按键已投进端口（序号 `seq`）。 */
  key(event: TerminalKeyEvent, seq: number): void {
    if (event.action === "release" || MODIFIER_CODE.test(event.code)) return;
    this.#sentAt.set(seq, this.#options.now());
    if (event.code === "Backspace" && !(event.mods & CHORD_MODS) && this.#retract()) return;
    if (event.mods & CHORD_MODS || !predictable(event.text)) return this.#interrupt();
    if (!this.#enabled) return;
    const anchor = this.#anchor();
    if (!anchor) return this.#interrupt();
    this.#predictions.push({
      seq,
      epoch: this.#epoch,
      ...anchor,
      text: event.text,
      writtenAt: undefined,
    });
    this.#publish();
  }

  /** 一段文本输入（粘贴、输入法提交）或鼠标按下（可能挪了光标）：内容和落点都猜不准，开新一轮。 */
  interrupt(seq: number): void {
    this.#sentAt.set(seq, this.#options.now());
    this.#interrupt();
  }

  /** `seq` 已写进 core（回执刚到）：取一次往返样本，这个预测之后的帧可以拿来核对了。 */
  written(seq: number): void {
    const now = this.#options.now();
    const sentAt = this.#sentAt.get(seq);
    this.#sentAt.delete(seq);
    if (sentAt !== undefined) this.#sample(now - sentAt);
    const prediction = this.#predictions.find((item) => item.seq === seq);
    if (prediction) prediction.writtenAt = now;
    this.#schedule();
  }

  /** `seq` 没送出：它和后面的预测都不会有回显。 */
  unsent(seq: number): void {
    this.#sentAt.delete(seq);
    if (this.#predictions.some((item) => item.seq === seq)) this.#kill();
  }

  /** 镜像应用了一份屏幕帧：核对已写出的预测。 */
  frame(): void {
    const cursor = this.#screen.getCursor();
    const remaining: Prediction[] = [];
    for (const prediction of this.#predictions) {
      if (prediction.writtenAt === undefined) {
        remaining.push(prediction);
        continue;
      }
      if (this.#cellText(prediction) === prediction.text) {
        this.#confirmedEpoch = Math.max(this.#confirmedEpoch, prediction.epoch);
        continue;
      }
      const passed = cursor.y !== prediction.row || cursor.x > prediction.col || !cursor.visible;
      if (passed) return this.#kill();
      remaining.push(prediction);
    }
    this.#predictions = remaining;
    this.#publish();
    this.#schedule();
  }

  /** 网格尺寸变了（或订阅重来）：位置全部作废。 */
  reset(): void {
    this.#kill();
  }

  /** 要画的预测：已确认的轮里还没回显的那些；没有时为 null。 */
  display(): TerminalPrediction | null {
    const cells = this.#predictions
      .filter((item) => item.epoch <= this.#confirmedEpoch)
      .map(({ col, row, text }) => ({ col, row, text }));
    const last = cells.at(-1);
    if (!last) return null;
    return { cells, cursor: { col: last.col + 1, row: last.row } };
  }

  dispose(): void {
    if (this.#timer !== undefined) this.#options.clearTimer(this.#timer);
    this.#timer = undefined;
    this.#predictions = [];
    this.#sentAt.clear();
  }

  /** 新预测落在哪：本轮最后一个预测之后，没有就在光标处；落到最后一列（要折行）或光标藏着时不预测。 */
  #anchor(): { col: number; row: number } | undefined {
    const last = this.#predictions.findLast((item) => item.epoch === this.#epoch);
    const cursor = this.#screen.getCursor();
    if (!last && !cursor.visible) return undefined;
    const anchor = last ? { col: last.col + 1, row: last.row } : { col: cursor.x, row: cursor.y };
    const { cols, rows } = this.#screen.getDimensions();
    if (anchor.col >= cols - 1 || anchor.row >= rows) return undefined;
    return anchor;
  }

  /** 退格：撤掉本轮最后一个还没回显的预测；本轮没有预测时返回 false（当普通控制键处理）。 */
  #retract(): boolean {
    const last = this.#predictions.at(-1);
    if (!last || last.epoch !== this.#epoch) return false;
    this.#predictions.pop();
    this.#publish();
    return true;
  }

  #interrupt() {
    this.#epoch += 1;
  }

  /** 猜错：整批撤回，开新一轮（新一轮又从试探开始）。 */
  #kill() {
    this.#predictions = [];
    this.#epoch += 1;
    this.#publish();
    this.#schedule();
  }

  #sample(rtt: number) {
    this.#rtt = this.#rtt === undefined ? rtt : this.#rtt + (rtt - this.#rtt) * RTT_GAIN;
    if (this.#rtt > LOCAL_ECHO_RTT_HIGH_MS) this.#enabled = true;
    else if (this.#rtt < LOCAL_ECHO_RTT_LOW_MS) this.#enabled = false;
  }

  #cellText(prediction: Prediction): string {
    const cell = this.#screen.getLine(prediction.row)?.[prediction.col];
    if (!cell || cell.width === 0 || cell.codepoint === 0) return "";
    if (cell.grapheme_len > 0)
      return this.#screen.getGraphemeString(prediction.row, prediction.col);
    return String.fromCodePoint(cell.codepoint);
  }

  #grace(): number {
    return Math.max(LOCAL_ECHO_GRACE_MS, 2 * (this.#rtt ?? 0));
  }

  /** 最早一个已写出、未确认的预测到期时撤回整批。 */
  #schedule() {
    if (this.#timer !== undefined) this.#options.clearTimer(this.#timer);
    this.#timer = undefined;
    let earliest = Number.POSITIVE_INFINITY;
    for (const { writtenAt } of this.#predictions)
      if (writtenAt !== undefined) earliest = Math.min(earliest, writtenAt);
    if (!Number.isFinite(earliest)) return;
    const wait = Math.max(0, earliest + this.#grace() - this.#options.now());
    this.#timer = this.#options.setTimer(() => {
      this.#timer = undefined;
      this.#kill();
    }, wait);
  }

  #publish() {
    const next = this.display();
    const key = next ? JSON.stringify(next) : "";
    if (key === this.#shownKey) return;
    this.#shownKey = key;
    this.#options.onChange(next);
  }
}
