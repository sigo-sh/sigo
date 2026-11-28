import { CanvasRenderer } from "ghostty-web";
import type { GhosttyTerminal } from "ghostty-web";

import { DEFAULT_APPEARANCE, parseAppearanceUpdate, wasmColor } from "./appearance.ts";
import type { TerminalAppearance, TerminalAppearanceUpdate, TerminalTheme } from "./appearance.ts";
import { Emitter } from "./emitter.ts";
import { ghosttyOf } from "./engine.ts";
import type { TerminalEngine } from "./engine.ts";
import type { CreateInputBackend, Preedit } from "./input/backend.ts";
import { encodeKey } from "./input/keyboard.ts";
import { PreeditOverlay } from "./input/preedit-overlay.ts";
import { createTextareaBackend } from "./input/textarea-backend.ts";
import { PointerController } from "./pointer/controller.ts";
import { TitleTracker } from "./title.ts";

/**
 * 用户输入。`kind` 区分来源，供工作台判断接管：
 * - `key`：非组合按键经 Ghostty 编码后的字节（含可打印字符、方向键、Ctrl 组合）。
 * - `paste`：粘贴；终端开了 bracketed paste 时已带括号。
 * - `text`：确认的文字：输入法选字确认（每段只发一次），或表情面板、听写等不经按键到达的文本。
 *   组合中的预编辑串不发出，组合本身不算输入。
 * - `mouse`：程序开启鼠标上报后，点击、拖动与滚轮编码成的字节（SIGO-152）。
 * - `wheel`：全屏程序（alt screen）里没有鼠标上报时，滚轮换成的方向键。
 *
 * `mouse` 与 `wheel` 来自指针，不是用户有意的键盘输入；工作台据此决定只在已持有输入权时送出、不隐式接管。
 */
export interface TerminalInput {
  readonly kind: "key" | "paste" | "text" | "mouse" | "wheel";
  readonly data: string;
}

/** 视口滚动位置。`offset` 是视口顶离底部回看了多少行（0 = 跟随最新输出）。 */
export interface TerminalScroll {
  readonly offset: number;
  readonly scrollbackLength: number;
}

export interface TerminalViewEvents {
  input: TerminalInput;
  /** 终端对查询序列（DSR 等）的自动回复；不是用户输入，不触发接管。 */
  reply: string;
  scroll: TerminalScroll;
  title: string;
  /** 选区变化（拖选结束、双击选词、清除）；内容为选中文本，清除时为空串。 */
  selection: string;
}

export interface TerminalViewOptions {
  engine: TerminalEngine;
  cols: number;
  rows: number;
  appearance?: TerminalAppearanceUpdate;
  /** 回看历史上限（行）。 */
  scrollback?: number;
  /** 输入框的读屏名称。 */
  label?: string;
  /**
   * 宿主先看按键：返回 false 时视图不处理这次按键，事件照常冒泡给宿主
   * （例如工作台的 Shift+Esc 退回视口）。
   */
  shouldHandleKey?: (event: KeyboardEvent) => boolean;
}

export interface TerminalView {
  readonly cols: number;
  readonly rows: number;
  /** 当前格子尺寸（CSS 像素），随字体与字号变化。 */
  readonly cellSize: { readonly width: number; readonly height: number };
  write(data: Uint8Array | string): void;
  resize(cols: number, rows: number): void;
  /** 以用户粘贴的方式送出文本（右键菜单等入口），按终端模式决定是否加 bracketed paste。 */
  paste(text: string): void;
  focus(): void;
  blur(): void;
  hasFocus(): boolean;
  /** 部分更新外观，输入先校验。改主题会重建终端引擎状态，画面清空，由调用方重放输出。 */
  setAppearance(update: TerminalAppearanceUpdate): void;
  getScroll(): TerminalScroll;
  /** 设置视口离底部的行数，超出范围时夹到 [0, scrollbackLength]。 */
  scrollTo(offset: number): void;
  /** 当前选中的文本；没有选区时为空串。 */
  getSelection(): string;
  clearSelection(): void;
  on<K extends keyof TerminalViewEvents>(
    type: K,
    listener: (payload: TerminalViewEvents[K]) => void,
  ): () => void;
  dispose(): void;
}

// 每格滚动的像素数没有统一标准：DOM_DELTA_PIXEL 按格高换算，LINE 直接是行，PAGE 按一屏。
const WHEEL_LINE_PIXELS = 33;

export function mountTerminalView(host: HTMLElement, options: TerminalViewOptions): TerminalView {
  return new View(host, options, createTextareaBackend);
}

function wasmConfig(theme: TerminalTheme, scrollback: number) {
  return {
    scrollbackLimit: scrollback,
    fgColor: wasmColor(theme.foreground),
    bgColor: wasmColor(theme.background),
    cursorColor: wasmColor(theme.cursor),
    palette: [
      theme.black,
      theme.red,
      theme.green,
      theme.yellow,
      theme.blue,
      theme.magenta,
      theme.cyan,
      theme.white,
      theme.brightBlack,
      theme.brightRed,
      theme.brightGreen,
      theme.brightYellow,
      theme.brightBlue,
      theme.brightMagenta,
      theme.brightCyan,
      theme.brightWhite,
    ].map(wasmColor),
  };
}

function assertSize(cols: number, rows: number) {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) {
    throw new RangeError(`终端行列须为正整数：${cols}×${rows}`);
  }
}

class View implements TerminalView {
  readonly #events = new Emitter<TerminalViewEvents>();
  readonly #engine;
  readonly #root: HTMLDivElement;
  readonly #canvas: HTMLCanvasElement;
  readonly #renderer: CanvasRenderer;
  readonly #encoder;
  readonly #input;
  readonly #pointer: PointerController;
  readonly #titles = new TitleTracker();
  readonly #scrollback: number;
  readonly #shouldHandleKey: ((event: KeyboardEvent) => boolean) | undefined;
  #terminal: GhosttyTerminal;
  #appearance: TerminalAppearance;
  #cols: number;
  #rows: number;
  #offset = 0;
  #wheelRemainder = 0;
  #frame: number | undefined;
  #forceFull = true;
  #disposed = false;
  readonly #preeditOverlay: PreeditOverlay;
  /** 组合中的预编辑串；不在组合中为 null。 */
  #preedit: Preedit | null = null;

  constructor(host: HTMLElement, options: TerminalViewOptions, createInput: CreateInputBackend) {
    assertSize(options.cols, options.rows);
    this.#engine = ghosttyOf(options.engine);
    this.#appearance = {
      ...DEFAULT_APPEARANCE,
      ...parseAppearanceUpdate(options.appearance ?? {}),
    };
    this.#cols = options.cols;
    this.#rows = options.rows;
    this.#scrollback = options.scrollback ?? 10_000;
    this.#shouldHandleKey = options.shouldHandleKey;

    this.#root = document.createElement("div");
    this.#root.dataset["terminalView"] = "";
    Object.assign(this.#root.style, {
      position: "relative",
      width: "max-content",
      height: "max-content",
    } satisfies Partial<CSSStyleDeclaration>);
    this.#canvas = document.createElement("canvas");
    this.#canvas.style.display = "block";
    this.#root.append(this.#canvas);
    host.append(this.#root);

    this.#terminal = this.#engine.createTerminal(
      this.#cols,
      this.#rows,
      wasmConfig(this.#appearance.theme, this.#scrollback),
    );
    this.#renderer = new CanvasRenderer(this.#canvas, {
      fontFamily: this.#appearance.fontFamily,
      fontSize: this.#appearance.fontSize,
      cursorStyle: this.#appearance.cursorStyle,
      cursorBlink: this.#appearance.cursorBlink,
      theme: this.#appearance.theme,
    });
    this.#renderer.resize(this.#cols, this.#rows);
    this.#encoder = this.#engine.createKeyEncoder();
    this.#input = createInput({
      parent: this.#root,
      label: options.label ?? "终端输入",
      sink: {
        key: (event) => this.#handleKey(event),
        paste: (text) => this.paste(text),
        compositionStart: () => this.#compositionStart(),
        compositionUpdate: (preedit) => this.#compositionUpdate(preedit),
        compositionEnd: () => this.#compositionEnd(),
        text: (data) => this.#events.emit("input", { kind: "text", data }),
      },
    });
    this.#input.setFont(this.#appearance.fontFamily, this.#appearance.fontSize);
    this.#preeditOverlay = new PreeditOverlay(this.#root);

    this.#pointer = new PointerController({
      root: this.#root,
      canvas: this.#canvas,
      input: this.#input.element,
      renderer: this.#renderer,
      terminal: () => this.#terminal,
      offset: () => this.#offset,
      setOffset: (offset) => this.#setOffset(offset),
      rows: () => this.#rows,
      cols: () => this.#cols,
      focusInput: () => this.#input.focus(),
      placeCaret: () => this.#placeCaret(),
      requestRender: () => this.#scheduleRender(),
      emitSelection: (text) => this.#events.emit("selection", text),
      emitMouse: (data) => this.#events.emit("input", { kind: "mouse", data }),
    });

    this.#root.addEventListener("mousedown", this.#onMouseDown);
    this.#root.addEventListener("wheel", this.#onWheel, { passive: false });
    this.#render();
  }

  get cols(): number {
    return this.#cols;
  }

  get rows(): number {
    return this.#rows;
  }

  get cellSize(): { readonly width: number; readonly height: number } {
    const { width, height } = this.#renderer.getMetrics();
    return { width, height };
  }

  write(data: Uint8Array | string): void {
    this.#assertOpen();
    const before = this.#terminal.getScrollbackLength();
    this.#pointer.write(data);
    for (let reply = this.#terminal.readResponse(); reply; reply = this.#terminal.readResponse()) {
      this.#events.emit("reply", reply);
    }
    // 回看中不被新输出拉回底部：视口按新增的历史行数下移，保持看着同一段内容。
    if (this.#offset > 0) {
      const after = this.#terminal.getScrollbackLength();
      this.#setOffset(this.#offset + Math.max(0, after - before));
    }
    const title = this.#titles.feed(data);
    if (title !== undefined) this.#events.emit("title", title);
    this.#scheduleRender();
  }

  resize(cols: number, rows: number): void {
    this.#assertOpen();
    assertSize(cols, rows);
    if (cols === this.#cols && rows === this.#rows) return;
    this.#cols = cols;
    this.#rows = rows;
    this.#terminal.resize(cols, rows);
    this.#renderer.resize(cols, rows);
    this.#pointer.reset();
    this.#setOffset(this.#offset);
    this.#forceFull = true;
    this.#render();
  }

  paste(text: string): void {
    this.#assertOpen();
    // 粘贴内容里夹带的结束括号会提前结束 bracketed paste，让后续文本被当成按键执行，先剔掉。
    const data = this.#terminal.hasBracketedPaste()
      ? `\x1b[200~${text.replaceAll("\x1b[201~", "")}\x1b[201~`
      : text;
    this.#events.emit("input", { kind: "paste", data });
  }

  focus(): void {
    this.#assertOpen();
    this.#input.focus();
  }

  blur(): void {
    this.#assertOpen();
    this.#input.blur();
  }

  hasFocus(): boolean {
    return !this.#disposed && this.#input.hasFocus();
  }

  setAppearance(input: TerminalAppearanceUpdate): void {
    this.#assertOpen();
    const update = parseAppearanceUpdate(input);
    const previous = this.#appearance;
    this.#appearance = { ...previous, ...update };
    const next = this.#appearance;
    if (next.fontFamily !== previous.fontFamily) this.#renderer.setFontFamily(next.fontFamily);
    if (next.fontSize !== previous.fontSize) this.#renderer.setFontSize(next.fontSize);
    if (next.cursorStyle !== previous.cursorStyle) this.#renderer.setCursorStyle(next.cursorStyle);
    if (next.cursorBlink !== previous.cursorBlink) this.#renderer.setCursorBlink(next.cursorBlink);
    if (next.fontFamily !== previous.fontFamily || next.fontSize !== previous.fontSize) {
      this.#input.setFont(next.fontFamily, next.fontSize);
    }
    if (update.theme) {
      // 格子颜色在写入时由 wasm 按建终端时的调色板定死，换主题只能重建终端状态。
      this.#renderer.setTheme(next.theme);
      this.#terminal.free();
      this.#terminal = this.#engine.createTerminal(
        this.#cols,
        this.#rows,
        wasmConfig(next.theme, this.#scrollback),
      );
      this.#pointer.reset();
      this.#setOffset(0);
    }
    this.#renderer.resize(this.#cols, this.#rows);
    this.#forceFull = true;
    this.#render();
  }

  getScroll(): TerminalScroll {
    return { offset: this.#offset, scrollbackLength: this.#scrollbackLength() };
  }

  scrollTo(offset: number): void {
    this.#assertOpen();
    if (!Number.isFinite(offset)) throw new RangeError(`滚动位置须为有限数：${offset}`);
    this.#setOffset(Math.round(offset));
  }

  getSelection(): string {
    return this.#disposed ? "" : this.#pointer.getSelection();
  }

  clearSelection(): void {
    this.#assertOpen();
    this.#pointer.clearSelection();
  }

  on<K extends keyof TerminalViewEvents>(
    type: K,
    listener: (payload: TerminalViewEvents[K]) => void,
  ): () => void {
    return this.#events.on(type, listener);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    if (this.#frame !== undefined) cancelAnimationFrame(this.#frame);
    this.#root.removeEventListener("mousedown", this.#onMouseDown);
    this.#root.removeEventListener("wheel", this.#onWheel);
    this.#pointer.dispose();
    this.#input.dispose();
    this.#preeditOverlay.dispose();
    this.#renderer.dispose();
    this.#encoder.dispose();
    this.#terminal.free();
    this.#root.remove();
    this.#events.clear();
  }

  #assertOpen() {
    if (this.#disposed) throw new Error("终端视图已销毁");
  }

  #scrollbackLength() {
    return this.#disposed ? 0 : this.#terminal.getScrollbackLength();
  }

  #setOffset(offset: number) {
    const next = Math.max(0, Math.min(this.#scrollbackLength(), offset));
    if (next === this.#offset) return;
    this.#offset = next;
    this.#pointer.onScroll();
    this.#scheduleRender();
    this.#events.emit("scroll", this.getScroll());
  }

  #handleKey(event: KeyboardEvent): boolean {
    if (this.#shouldHandleKey && !this.#shouldHandleKey(event)) return false;
    const data = encodeKey(
      this.#encoder,
      {
        applicationCursor: this.#terminal.getMode(1),
        applicationKeypad: this.#terminal.getMode(66),
      },
      event,
    );
    if (data === null) return false;
    this.#events.emit("input", { kind: "key", data });
    return true;
  }

  #compositionStart() {
    // 在回看历史里开始组合：先回到底部，让候选框和预编辑串贴住真实光标，而不是视口里的旧位置。
    if (this.#offset > 0) this.#setOffset(0);
    this.#preedit = { text: "", selectionStart: 0, selectionEnd: 0 };
    this.#placeCaret();
  }

  #compositionUpdate(preedit: Preedit) {
    this.#preedit = preedit;
    this.#placeCaret();
  }

  #compositionEnd() {
    this.#preedit = null;
    this.#preeditOverlay.hide();
  }

  #onMouseDown = (event: MouseEvent) => {
    // 点进终端一律落到唯一的输入元素；阻止默认行为，免得焦点落到 canvas 或页面上。
    event.preventDefault();
    this.#input.focus();
  };

  #onWheel = (event: WheelEvent) => {
    event.preventDefault();
    const { height } = this.#renderer.getMetrics();
    let lines: number;
    if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) lines = event.deltaY;
    else if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) lines = event.deltaY * this.#rows;
    else lines = event.deltaY / (height || WHEEL_LINE_PIXELS);
    lines += this.#wheelRemainder;
    const whole = Math.trunc(lines);
    this.#wheelRemainder = lines - whole;
    if (whole === 0) return;
    if (this.#pointer.wheel(event, whole)) return;
    if (this.#terminal.isAlternateScreen()) {
      // 全屏程序没有回看历史：滚轮换成方向键送给程序（鼠标上报在 SIGO-152 接入）。
      const arrow = this.#terminal.getMode(1)
        ? whole < 0
          ? "\x1bOA"
          : "\x1bOB"
        : whole < 0
          ? "\x1b[A"
          : "\x1b[B";
      this.#events.emit("input", { kind: "wheel", data: arrow.repeat(Math.min(Math.abs(whole), 5)) });
      return;
    }
    this.#setOffset(this.#offset - whole);
  };

  #scheduleRender() {
    if (this.#frame !== undefined || this.#disposed) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = undefined;
      this.#render();
    });
  }

  #render() {
    if (this.#disposed) return;
    const terminal = this.#terminal;
    const scrollback = {
      getScrollbackLength: () => terminal.getScrollbackLength(),
      getScrollbackLine: (offset: number) => terminal.getScrollbackLine(offset),
    };
    const scrollbar = this.#pointer.scrollbarFrame();
    const force = this.#forceFull || scrollbar.repaint;
    this.#forceFull = false;
    this.#renderer.render(terminal, force, this.#offset, scrollback, scrollbar.opacity);
    this.#placeCaret();
    // 光标闪烁要持续重画；不闪时只在有变化时画。
    if (this.#appearance.cursorBlink) this.#scheduleRender();
  }

  /** 输入框与预编辑串跟随真实光标（程序隐藏光标时也一样）。 */
  #placeCaret() {
    if (this.#pointer.holdsCaret) return;
    const cursor = this.#terminal.getCursor();
    const { width, height } = this.#renderer.getMetrics();
    this.#input.placeCaret({
      left: cursor.x * width,
      top: (cursor.y + this.#offset) * height,
      width,
      height,
    });
    if (this.#preedit) {
      this.#preeditOverlay.show(this.#preedit, {
        col: cursor.x,
        row: cursor.y + this.#offset,
        cols: this.#cols,
        rows: this.#rows,
        cellWidth: width,
        cellHeight: height,
        fontFamily: this.#appearance.fontFamily,
        fontSize: this.#appearance.fontSize,
        foreground: this.#appearance.theme.foreground,
        background: this.#appearance.theme.background,
      });
    }
  }
}
