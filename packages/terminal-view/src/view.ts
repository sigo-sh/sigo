import { ScreenReaderLayer } from "./a11y/screen-reader.ts";
import {
  ANSI_SLOTS,
  applyAppearanceUpdate,
  DEFAULT_APPEARANCE,
  parseThemeColor,
  wasmColor,
} from "./appearance.ts";
import type { TerminalAppearance, TerminalAppearanceUpdate, TerminalTheme } from "./appearance.ts";
import { Emitter } from "./emitter.ts";
import { buildOverlay, sameOverlay } from "./external-overlay.ts";
import { ImageLayer } from "./images.ts";
import type { CreateInputBackend, Preedit } from "./input/backend.ts";
import { keyEventOf } from "./input/keyboard.ts";
import { createTextareaBackend } from "./input/textarea-backend.ts";
import { measureCell } from "./metrics.ts";
import type {
  ExternalRendererOverlay,
  ExternalTerminalModel,
  ExternalTerminalRenderer,
  TerminalModelColors,
  TerminalPrediction,
} from "./model.ts";
import { PointerController } from "./pointer/controller.ts";
import type { CellMetrics, PointerPaint } from "./pointer/paint.ts";
import type {
  TerminalScroll,
  TerminalView,
  TerminalViewEvents,
  TerminalViewOptions,
} from "./view-api.ts";
import { WheelLines, wheelArrows } from "./wheel.ts";

// 终端视图（ADR-0013 / ADR-0018）：终端状态来自外部的屏幕镜像（终端 Host 的差分帧），画面交给外部渲染器
// （Worker 里的 Rust 渲染器）。视图只管输入层、指针层、读屏层，把外观与交互图层推给渲染器（SIGO-187 起
// 不再有本地 VT 解析与主线程 Canvas 渲染）。

export function mountTerminalView(host: HTMLElement, options: TerminalViewOptions): TerminalView {
  return new View(host, options, createTextareaBackend);
}

/** 交给屏幕镜像的主题色：默认前景 + 16 色调色板（0 表示主题没给）。 */
function modelColors(theme: TerminalTheme): TerminalModelColors {
  return {
    foreground: wasmColor(theme.foreground),
    palette: ANSI_SLOTS.map((slot) => wasmColor(theme[slot])),
  };
}

function assertSize(cols: number, rows: number) {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) {
    throw new RangeError(`终端行列须为正整数：${cols}×${rows}`);
  }
}

class View implements TerminalView {
  readonly #events = new Emitter<TerminalViewEvents>();
  readonly #root: HTMLDivElement;
  /** 交给渲染器的容器（画布由渲染器在里面建、换）。指针层按它换算坐标。 */
  readonly #screen: HTMLDivElement;
  /** 视图自己量的格子（字体变了重量）。 */
  #cell: CellMetrics;
  /** 渲染器的画布是否因隐藏而释放（显示时再推一次外观建回来）。 */
  #released = false;
  /** 已发出 press 的按键（按物理键），松开时据此补 release。 */
  readonly #pressed = new Set<string>();
  readonly #input;
  readonly #pointer: PointerController;
  /** 上次 refresh 时镜像的历史行数（回看时按增量下移视口）。 */
  #knownScrollback = 0;
  readonly #shouldHandleKey: ((event: KeyboardEvent) => boolean) | undefined;
  /** 屏幕镜像（终端 Host 的差分帧驱动）。 */
  readonly #terminal: ExternalTerminalModel;
  readonly #renderer: ExternalTerminalRenderer;
  #appearance: TerminalAppearance;
  /** 覆盖默认底色（窗格卡片表面）；undefined 时跟主题。只影响渲染器，不改终端状态。 */
  #surface: string | undefined;
  #cols: number;
  #rows: number;
  #offset = 0;
  readonly #wheel = new WheelLines();
  #frame: number | undefined;
  #disposed = false;
  #visible = true;
  /** 隐藏时是否保留画布像素；不保留时隐藏即请渲染器释放，显示时整屏重画。 */
  #retainCanvas = true;
  /** 输入框是否聚焦；决定光标画实心还是空心。 */
  #focused = false;
  /** 组合中的预编辑串；不在组合中为 null。 */
  #preedit: Preedit | null = null;
  /** 上次推给渲染器的交互图层（没变就不再推）。 */
  #overlay: ExternalRendererOverlay | undefined;
  /** 本地预测回显（SIGO-191，宿主算好）：随交互图层推给渲染器。 */
  #prediction: TerminalPrediction | null = null;
  /** 最近一帧的滚动条不透明度（图层在帧外推送时沿用）。 */
  #scrollbarOpacity = 0;
  /** 读屏层（SIGO-188）：可见行的隐藏 DOM 镜像与新输出播报，节流更新，不进绘制。 */
  readonly #reader: ScreenReaderLayer;
  /** kitty 图片图层（SIGO-193）：画布上方按格子摆放的图片。 */
  readonly #images: ImageLayer;
  /** 上次报出的「终端得到焦点」（输入框聚焦且窗口在前台，SIGO-193 焦点上报用）。 */
  #reportedFocus = false;

  constructor(host: HTMLElement, options: TerminalViewOptions, createInput: CreateInputBackend) {
    assertSize(options.cols, options.rows);
    this.#appearance = applyAppearanceUpdate(DEFAULT_APPEARANCE, options.appearance ?? {});
    this.#cols = options.cols;
    this.#rows = options.rows;
    this.#shouldHandleKey = options.shouldHandleKey;
    this.#terminal = options.model;
    this.#renderer = options.renderer;

    this.#root = document.createElement("div");
    this.#root.dataset["terminalView"] = "";
    Object.assign(this.#root.style, {
      position: "relative",
      width: "max-content",
      height: "max-content",
    } satisfies Partial<CSSStyleDeclaration>);
    this.#screen = document.createElement("div");
    this.#screen.style.display = "block";
    this.#cell = measureCell(this.#appearance.fontFamily, this.#appearance.fontSize);
    this.#root.append(this.#screen);
    this.#images = new ImageLayer(this.#root);
    host.append(this.#root);

    this.#terminal.setColors(modelColors(this.#appearance.theme));
    this.#renderer.attach(this.#screen);
    this.#syncRenderer();
    this.#input = createInput({
      parent: this.#root,
      label: options.label ?? "终端输入",
      sink: {
        key: (event) => this.#handleKey(event),
        keyUp: (event) => this.#handleKeyUp(event),
        paste: (text) => this.paste(text),
        compositionStart: () => this.#compositionStart(),
        compositionUpdate: (preedit) => this.#compositionUpdate(preedit),
        compositionEnd: () => this.#compositionEnd(),
        text: (data) => this.#events.emit("input", { kind: "text", data }),
      },
    });
    this.#input.setFont(this.#appearance.fontFamily, this.#appearance.fontSize);

    this.#pointer = new PointerController({
      root: this.#root,
      canvas: this.#screen,
      input: this.#input.element,
      paint: this.#paint(),
      terminal: () => this.#terminal,
      offset: () => this.#offset,
      setOffset: (offset) => this.#setOffset(offset),
      rows: () => this.#rows,
      cols: () => this.#cols,
      focusInput: () => this.#input.focus(),
      placeCaret: () => this.#placeCaret(),
      requestRender: () => this.#scheduleRender(),
      emitSelection: (text) => this.#events.emit("selection", text),
      emitMouse: (mouse) => this.#events.emit("input", { kind: "mouse", data: "", mouse }),
    });

    this.#reader = new ScreenReaderLayer(this.#root, {
      terminal: () => this.#terminal,
      cols: () => this.#cols,
      rows: () => this.#rows,
      offset: () => this.#offset,
    });
    this.#events.on("input", (input) => {
      if (input.kind === "key" || input.kind === "text") this.#reader.noteTyped(input.data);
    });

    this.#root.addEventListener("mousedown", this.#onMouseDown);
    this.#root.addEventListener("wheel", this.#onWheel, { passive: false });
    this.#input.element.addEventListener("focus", this.#onFocusChange);
    this.#input.element.addEventListener("blur", this.#onFocusChange);
    this.#input.element.addEventListener("focus", this.#onFocusReport);
    this.#input.element.addEventListener("blur", this.#onFocusReport);
    this.#scheduleRender();
  }

  get cols(): number {
    return this.#cols;
  }

  get rows(): number {
    return this.#rows;
  }

  get cellSize(): { readonly width: number; readonly height: number } {
    const { width, height } = this.#cell;
    return { width, height };
  }

  /** 交给指针层的画面接口：选区与悬停链接经交互图层推给渲染器（#syncOverlay），这里只给度量。 */
  #paint(): PointerPaint {
    return {
      getMetrics: () => this.#cell,
      setHoveredLinkRange: () => {},
      setSelection: () => {},
    };
  }

  refresh(): void {
    this.#assertOpen();
    // 镜像的历史也会增长（SIGO-181）：回看中按新增的历史行数下移视口，保持看着同一段内容。
    const after = this.#terminal.getScrollbackLength();
    if (this.#offset > 0)
      this.#setOffset(this.#offset + Math.max(0, after - this.#knownScrollback));
    this.#knownScrollback = after;
    this.#reader.invalidate();
    if (this.#visible) {
      // 渲染器收到同一份差分帧后自己画：输入框与图层当场跟上（与帧同一任务发出），不等下一帧。
      this.#placeCaret();
      this.#syncOverlay();
      this.#syncImages();
    }
    this.#scheduleRender();
  }

  resize(cols: number, rows: number): void {
    this.#assertOpen();
    assertSize(cols, rows);
    if (cols === this.#cols && rows === this.#rows) return;
    this.#cols = cols;
    this.#rows = rows;
    this.#pointer.reset();
    this.#setOffset(this.#offset);
    this.#syncRenderer();
    this.#reader.reset();
    this.#scheduleRender();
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

  setVisible(visible: boolean): void {
    this.#assertOpen();
    if (visible === this.#visible) return;
    this.#visible = visible;
    this.#reader.setVisible(visible);
    if (visible) {
      if (this.#released) {
        // 隐藏时释放了画布：再推一次外观，渲染器按尺寸建回画布并整屏重画。
        this.#released = false;
        this.#syncRenderer();
      }
      this.#scheduleRender();
    } else {
      if (this.#frame !== undefined) cancelAnimationFrame(this.#frame);
      this.#frame = undefined;
      this.#input.cancelComposition?.();
      this.#input.blur();
      if (!this.#retainCanvas) this.#releaseCanvas();
    }
  }

  setRetainCanvas(retain: boolean): void {
    this.#assertOpen();
    if (retain === this.#retainCanvas) return;
    this.#retainCanvas = retain;
    if (!retain && !this.#visible) this.#releaseCanvas();
  }

  #releaseCanvas() {
    if (this.#released) return;
    // 画布在 Worker 里：让渲染器释放画布像素（网格留着），显示时再推外观建回来。
    this.#renderer.release();
    this.#released = true;
  }

  setAppearance(input: TerminalAppearanceUpdate): void {
    this.#assertOpen();
    const previous = this.#appearance;
    const next = applyAppearanceUpdate(previous, input);
    if (
      next.fontFamily === previous.fontFamily &&
      next.fontSize === previous.fontSize &&
      next.cursorStyle === previous.cursorStyle &&
      next.cursorBlink === previous.cursorBlink &&
      next.theme === previous.theme
    )
      return;
    this.#appearance = next;
    if (next.fontFamily !== previous.fontFamily || next.fontSize !== previous.fontSize) {
      this.#input.setFont(next.fontFamily, next.fontSize);
      this.#cell = measureCell(next.fontFamily, next.fontSize);
    }
    // 屏幕镜像按颜色来源保存格子：换主题只换解析用的主题色，内容不动。
    if (next.theme !== previous.theme) this.#terminal.setColors(modelColors(next.theme));
    this.#syncRenderer();
    this.#scheduleRender();
  }

  setSurface(color: string): void {
    this.#assertOpen();
    const next = parseThemeColor(color);
    if (next === this.#surface) return;
    this.#surface = next;
    // 只换渲染器的默认底色：空格子和没有显式底的格子跟着变，画面内容不动。
    this.#syncRenderer();
  }

  /** 把外观推给渲染器，并按格子度量铺好容器的 CSS 尺寸。 */
  #syncRenderer() {
    const { width, height, baseline } = this.#cell;
    this.#screen.style.width = `${this.#cols * width}px`;
    this.#screen.style.height = `${this.#rows * height}px`;
    const { theme, fontFamily, fontSize, cursorStyle } = this.#appearance;
    const colors = modelColors(theme);
    this.#renderer.configure({
      cols: this.#cols,
      rows: this.#rows,
      cellWidth: width,
      cellHeight: height,
      baseline,
      dpr: window.devicePixelRatio || 1,
      fontFamily,
      fontSize,
      foreground: colors.foreground ?? 0,
      background: wasmColor(this.#surface ?? theme.background ?? DEFAULT_BACKGROUND),
      cursor: wasmColor(theme.cursor ?? DEFAULT_CURSOR),
      palette: colors.palette ?? [],
      cursorStyle,
      focused: this.#focused,
      cursorBlink: this.#appearance.cursorBlink,
      selectionBackground: wasmColor(theme.selectionBackground ?? DEFAULT_SELECTION_BACKGROUND),
      selectionForeground: wasmColor(theme.selectionForeground ?? DEFAULT_SELECTION_FOREGROUND),
    });
  }

  /** 把交互图层（选区、链接、滚动条、预编辑、回看历史）推给渲染器；与上次一样就不推。 */
  #syncOverlay() {
    const { width, height } = this.#cell;
    const cursor = this.#terminal.getCursor();
    const next = buildOverlay({
      terminal: this.#terminal,
      cols: this.#cols,
      rows: this.#rows,
      offset: this.#offset,
      cellWidth: width,
      cellHeight: height,
      ...this.#pointer.layers(),
      scrollbarOpacity: this.#scrollbarOpacity,
      preedit: this.#preedit && {
        value: this.#preedit,
        col: cursor.x,
        row: cursor.y + this.#offset,
      },
      prediction: this.#prediction,
    });
    if (this.#overlay && sameOverlay(this.#overlay, next)) return;
    this.#overlay = next;
    this.#renderer.overlay(next);
  }

  setPrediction(prediction: TerminalPrediction | null): void {
    this.#assertOpen();
    this.#prediction = prediction;
    // 与差分帧同一任务推出：确认回显的那一帧里预测同时撤下，不闪。
    if (this.#visible) this.#syncOverlay();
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
    this.#input.element.removeEventListener("focus", this.#onFocusChange);
    this.#input.element.removeEventListener("blur", this.#onFocusChange);
    this.#input.element.removeEventListener("focus", this.#onFocusReport);
    this.#input.element.removeEventListener("blur", this.#onFocusReport);
    this.#images.dispose();
    this.#pointer.dispose();
    this.#reader.dispose();
    this.#input.dispose();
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
    this.#reader.invalidate();
    this.#scheduleRender();
    this.#events.emit("scroll", this.getScroll());
  }

  /** 按键（SIGO-186）：只说按了什么，`data` 是这次按键打出的字（供提示），字节由终端 Host 编码。 */
  #handleKey(event: KeyboardEvent): boolean {
    if (this.#shouldHandleKey && !this.#shouldHandleKey(event)) return false;
    const key = keyEventOf(event, event.repeat ? "repeat" : "press");
    if (!key) return false;
    this.#pressed.add(key.code);
    const typed = !event.ctrlKey && !event.altKey && !event.metaKey;
    const data = typed ? (key.text ?? "") : "";
    this.#events.emit("input", { kind: "key", data, key, at: event.timeStamp });
    return true;
  }

  /** 松开已发出 press 的按键：补一次 release（Host 只在程序要求报事件类型时编码出字节）。 */
  #handleKeyUp(event: KeyboardEvent) {
    if (!this.#pressed.delete(event.code || "Unidentified")) return;
    const key = keyEventOf(event, "release");
    if (key) this.#events.emit("input", { kind: "key", data: "", key, at: event.timeStamp });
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
    this.#syncOverlay();
  }

  #compositionEnd() {
    this.#preedit = null;
    this.#syncOverlay();
  }

  #onFocusChange = () => {
    const focused = this.#input.hasFocus();
    if (focused === this.#focused) return;
    this.#focused = focused;
    // 失焦后收不到 keyup：按下的键不再补 release。
    if (!focused) this.#pressed.clear();
    this.#syncRenderer();
    this.#scheduleRender();
  };

  /** 焦点上报（SIGO-193）：输入框聚焦且窗口在前台算得到焦点；切窗口时输入框也会收到 focus / blur。 */
  #onFocusReport = () => {
    const focused = this.#input.hasFocus() && document.hasFocus();
    if (focused === this.#reportedFocus) return;
    this.#reportedFocus = focused;
    this.#events.emit("focus", focused);
  };

  #onMouseDown = (event: MouseEvent) => {
    // 点进终端一律落到唯一的输入元素；阻止默认行为，免得焦点落到画布或页面上。
    event.preventDefault();
    this.#input.focus();
  };

  #onWheel = (event: WheelEvent) => {
    event.preventDefault();
    const lines = this.#wheel.lines(event, this.#cell.height, this.#rows);
    if (lines === 0) return;
    if (this.#pointer.wheel(event, lines)) return;
    if (this.#terminal.isAlternateScreen()) {
      // 全屏程序没有回看历史，又没开鼠标上报：滚轮换成方向键送给程序。
      this.#events.emit("input", {
        kind: "wheel",
        data: wheelArrows(lines, this.#terminal.getMode(1)),
      });
      return;
    }
    this.#setOffset(this.#offset - lines);
  };

  #scheduleRender() {
    if (!this.#visible || this.#frame !== undefined || this.#disposed) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = undefined;
      this.#draw();
    });
  }

  /** 每帧：画面由渲染器在 Worker 里画；主线程只让输入框跟住光标，并把交互图层推过去（光标闪烁也归渲染器）。 */
  #draw() {
    if (this.#disposed || !this.#visible) return;
    this.#scrollbarOpacity = this.#pointer.scrollbarFrame().opacity;
    this.#placeCaret();
    this.#syncOverlay();
    this.#syncImages();
  }

  #syncImages() {
    const { width, height } = this.#cell;
    this.#images.sync(this.#terminal.images?.(), {
      cellWidth: width,
      cellHeight: height,
      cols: this.#cols,
      rows: this.#rows,
      offset: this.#offset,
    });
  }

  /** 输入框跟随真实光标（程序隐藏光标时也一样）；预编辑串由渲染器画在光标格（图层）。 */
  #placeCaret() {
    if (this.#pointer.holdsCaret) return;
    const cursor = this.#terminal.getCursor();
    const { width, height } = this.#cell;
    this.#input.placeCaret({
      left: cursor.x * width,
      top: (cursor.y + this.#offset) * height,
      width,
      height,
    });
  }
}

/** 主题没给时的默认底色、光标色与选区色（沿用 ghostty-web 渲染器的默认值，界面观感不变）。 */
const DEFAULT_BACKGROUND = "#1e1e1e";
const DEFAULT_CURSOR = "#ffffff";
const DEFAULT_SELECTION_BACKGROUND = "#d4d4d4";
const DEFAULT_SELECTION_FOREGROUND = "#1e1e1e";
