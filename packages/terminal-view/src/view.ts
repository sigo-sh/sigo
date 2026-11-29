import { CanvasRenderer } from "ghostty-web";
import type { SelectionManager } from "ghostty-web";

import { ScreenReaderLayer } from "./a11y/screen-reader.ts";
import {
  ANSI_SLOTS,
  applyAppearanceUpdate,
  DEFAULT_APPEARANCE,
  parseThemeColor,
  wasmColor,
} from "./appearance.ts";
import type { TerminalAppearance, TerminalAppearanceUpdate, TerminalTheme } from "./appearance.ts";
import { installFocusAwareCursor } from "./cursor.ts";
import { Emitter } from "./emitter.ts";
import { ghosttyOf } from "./engine.ts";
import { buildOverlay, sameOverlay } from "./external-overlay.ts";
import { frameCells } from "./frame-cells.ts";
import type { CreateInputBackend, Preedit } from "./input/backend.ts";
import { encodeKey, keyEventOf } from "./input/keyboard.ts";
import { PreeditOverlay } from "./input/preedit-overlay.ts";
import { createTextareaBackend } from "./input/textarea-backend.ts";
import { measureCell } from "./metrics.ts";
import type {
  ExternalRendererOverlay,
  ExternalTerminalModel,
  ExternalTerminalRenderer,
  TerminalModel,
  TerminalModelColors,
  TerminalPrediction,
} from "./model.ts";
import { PointerController } from "./pointer/controller.ts";
import type { CellMetrics, PointerPaint } from "./pointer/paint.ts";
import { TitleTracker } from "./title.ts";
import type {
  TerminalScroll,
  TerminalView,
  TerminalViewEvents,
  TerminalViewOptions,
} from "./view-api.ts";
import { WheelLines, wheelArrows } from "./wheel.ts";

export function mountTerminalView(host: HTMLElement, options: TerminalViewOptions): TerminalView {
  return new View(host, options, createTextareaBackend);
}

function wasmConfig(theme: TerminalTheme, scrollback: number) {
  return {
    scrollbackLimit: scrollback,
    fgColor: wasmColor(theme.foreground),
    // 默认底色不交给 wasm：空格子与 default 底留空(0)，由渲染器的 theme.background 画。
    // 这样窗格换表面时只换渲染器底色，不必重建终端状态（决策 0023）。
    bgColor: 0,
    cursorColor: wasmColor(theme.cursor),
    palette: ANSI_SLOTS.map((slot) => wasmColor(theme[slot])),
  };
}

/** 交给外部屏幕镜像的主题色：与 wasm 配置同一来源（默认前景 + 16 色调色板）。 */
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
  readonly #engine;
  readonly #root: HTMLDivElement;
  /** 上屏的元素：平时就是 CanvasRenderer 的画布；有外部渲染器时是交给它的容器。指针层按它换算坐标。 */
  readonly #screen: HTMLElement;
  /** 现有渲染器（主线程 Canvas 2D）；有外部渲染器时不建（SIGO-187）。 */
  readonly #canvas:
    | { readonly element: HTMLCanvasElement; readonly renderer: CanvasRenderer }
    | undefined;
  /** 有外部渲染器时视图自己量的格子（字体变了重量）。 */
  #cell: CellMetrics | undefined;
  /** 外部渲染器的画布是否因隐藏而释放（显示时再推一次外观建回来）。 */
  #externalReleased = false;
  /** 语义化输入：按键与鼠标只发事件，不在视图里编码（SIGO-186）。 */
  readonly #inputEvents: boolean;
  /** 已发出 press 的按键（按物理键），松开时据此补 release。 */
  readonly #pressed = new Set<string>();
  readonly #input;
  readonly #pointer: PointerController;
  readonly #titles = new TitleTracker();
  readonly #scrollback: number;
  /** 上次 refresh 时外部镜像的历史行数（回看时按增量下移视口）。 */
  #knownScrollback = 0;
  readonly #shouldHandleKey: ((event: KeyboardEvent) => boolean) | undefined;
  #terminal: TerminalModel;
  /** 外部持有的屏幕镜像（终端 Host 路径）；有它时视图不建 wasm 终端，也不解析 VT。 */
  readonly #external: ExternalTerminalModel | undefined;
  /** 外部渲染器（Worker 里的 wgpu 渲染器）；有它时画面归它，视图自己量格子、不建 CanvasRenderer。 */
  readonly #externalRenderer: ExternalTerminalRenderer | undefined;
  #appearance: TerminalAppearance;
  /** 覆盖默认底色（窗格卡片表面）；undefined 时跟主题。只影响渲染器，不改终端状态。 */
  #surface: string | undefined;
  #cols: number;
  #rows: number;
  #offset = 0;
  readonly #wheel = new WheelLines();
  #frame: number | undefined;
  #forceFull = true;
  #disposed = false;
  #visible = true;
  #needsCanvasResize = false;
  /** 隐藏期间是否已经预画过一帧（每次隐藏最多一次）。 */
  #preparedWhileHidden = false;
  #prepareTimer: ReturnType<typeof setTimeout> | undefined;
  /** 隐藏时是否保留画布像素；不保留时释放画布内存，只留仿真状态，显示时重新分配并整屏重画。 */
  #retainCanvas = true;
  /** 输入框是否聚焦；决定光标画实心还是空心。 */
  #focused = false;
  /** 预编辑串的 DOM 覆盖层（只在现有渲染器下用；外部渲染器把预编辑画在图层里）。 */
  readonly #preeditOverlay: PreeditOverlay | undefined;
  /** 组合中的预编辑串；不在组合中为 null。 */
  #preedit: Preedit | null = null;
  /** 上次推给外部渲染器的交互图层（没变就不再推）。 */
  #overlay: ExternalRendererOverlay | undefined;
  /** 本地预测回显（SIGO-191，宿主算好）：随交互图层推给外部渲染器。 */
  #prediction: TerminalPrediction | null = null;
  /** 最近一帧的滚动条不透明度（外部渲染器的图层在帧外推送时沿用）。 */
  #scrollbarOpacity = 0;
  /** 读屏层（SIGO-188）：可见行的隐藏 DOM 镜像与新输出播报，节流更新，不进绘制。 */
  readonly #reader: ScreenReaderLayer;

  constructor(host: HTMLElement, options: TerminalViewOptions, createInput: CreateInputBackend) {
    assertSize(options.cols, options.rows);
    this.#engine = ghosttyOf(options.engine);
    this.#appearance = applyAppearanceUpdate(DEFAULT_APPEARANCE, options.appearance ?? {});
    this.#cols = options.cols;
    this.#rows = options.rows;
    this.#scrollback = options.scrollback ?? 10_000;
    this.#shouldHandleKey = options.shouldHandleKey;
    this.#inputEvents = options.inputEvents === true;

    this.#root = document.createElement("div");
    this.#root.dataset["terminalView"] = "";
    Object.assign(this.#root.style, {
      position: "relative",
      width: "max-content",
      height: "max-content",
    } satisfies Partial<CSSStyleDeclaration>);
    this.#externalRenderer = options.renderer;
    if (this.#externalRenderer) {
      // 外部渲染器：上屏的是一个容器（画布由渲染器在里面建、换），格子由视图自己量。
      this.#screen = document.createElement("div");
      this.#cell = measureCell(this.#appearance.fontFamily, this.#appearance.fontSize);
    } else {
      const element = document.createElement("canvas");
      // macOS 上 Chromium 画 canvas 文字默认走 CoreText 笔画加粗；关掉后与原生终端（Ghostty/GPUI）粗细一致。
      // 实测同一行 JetBrains Mono 墨量降约 23%，Chrome 与 Electron 一致；其他平台不认此属性，无副作用。
      element.style.setProperty("-webkit-font-smoothing", "antialiased");
      this.#screen = element;
      this.#canvas = {
        element,
        renderer: new CanvasRenderer(element, {
          fontFamily: this.#appearance.fontFamily,
          fontSize: this.#appearance.fontSize,
          cursorStyle: this.#appearance.cursorStyle,
          cursorBlink: this.#appearance.cursorBlink,
          theme: this.#appearance.theme,
        }),
      };
    }
    this.#screen.style.display = "block";
    this.#root.append(this.#screen);
    host.append(this.#root);

    this.#external = options.model;
    if (this.#external) this.#external.setColors(modelColors(this.#appearance.theme));
    this.#terminal =
      this.#external ??
      this.#engine.createTerminal(
        this.#cols,
        this.#rows,
        wasmConfig(this.#appearance.theme, this.#scrollback),
      );
    if (this.#canvas) {
      installFocusAwareCursor(this.#canvas.renderer, this.#canvas.element, {
        focused: () => this.#focused,
        // 未给光标色时与渲染器实心光标同色（ghostty-web 默认 #ffffff）。
        color: () => this.#appearance.theme.cursor ?? "#ffffff",
      });
      this.#canvas.renderer.resize(this.#cols, this.#rows);
    }
    if (this.#externalRenderer) {
      this.#externalRenderer.attach(this.#screen);
      this.#syncExternalRenderer();
    }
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
    this.#preeditOverlay = this.#canvas ? new PreeditOverlay(this.#root) : undefined;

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
      emitMouse: (data, mouse) => {
        if (this.#inputEvents) this.#events.emit("input", { kind: "mouse", data: "", mouse });
        else if (data !== null) this.#events.emit("input", { kind: "mouse", data });
      },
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
    this.#render();
  }

  get cols(): number {
    return this.#cols;
  }

  get rows(): number {
    return this.#rows;
  }

  get cellSize(): { readonly width: number; readonly height: number } {
    const { width, height } = this.#metrics();
    return { width, height };
  }

  /** 格子度量：现有渲染器量的，或外部渲染器下视图自己量的。 */
  #metrics(): CellMetrics {
    const metrics = this.#canvas?.renderer.getMetrics() ?? this.#cell;
    if (!metrics) throw new Error("终端视图没有格子度量");
    return metrics;
  }

  /** 交给指针层的画面接口：现有渲染器直接读选区与悬停链接；外部渲染器经交互图层推送（#syncOverlay）。 */
  #paint(): PointerPaint {
    const canvas = this.#canvas;
    if (!canvas) {
      return {
        getMetrics: () => this.#metrics(),
        setHoveredLinkRange: () => {},
        setSelection: () => {},
      };
    }
    return {
      getMetrics: () => canvas.renderer.getMetrics(),
      setHoveredLinkRange: (range) => canvas.renderer.setHoveredLinkRange(range),
      // CanvasRenderer 只调用选区的四个读方法，自写的选区模型按同样形状交过去（见 pointer/controller.ts）。
      setSelection: (target) =>
        canvas.renderer.setSelectionManager(target as unknown as SelectionManager),
    };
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
    this.#reader.invalidate();
    this.#scheduleRender();
  }

  refresh(): void {
    this.#assertOpen();
    // 外部镜像（SIGO-181）的历史也会增长：回看中同样按新增的历史行数下移视口，保持看着同一段内容。
    const after = this.#terminal.getScrollbackLength();
    if (this.#offset > 0)
      this.#setOffset(this.#offset + Math.max(0, after - this.#knownScrollback));
    this.#knownScrollback = after;
    this.#reader.invalidate();
    if (this.#externalRenderer && this.#visible) {
      // 外部渲染器收到同一份差分帧后自己画：输入框与图层当场跟上（与帧同一任务发出），不等下一帧。
      this.#placeCaret();
      this.#syncOverlay();
    }
    this.#scheduleRender();
  }

  resize(cols: number, rows: number): void {
    this.#assertOpen();
    assertSize(cols, rows);
    if (cols === this.#cols && rows === this.#rows) return;
    this.#cols = cols;
    this.#rows = rows;
    this.#terminal.resize(cols, rows);
    if (this.#visible) this.#canvas?.renderer.resize(cols, rows);
    else this.#needsCanvasResize = true;
    this.#pointer.reset();
    this.#setOffset(this.#offset);
    this.#forceFull = true;
    this.#syncExternalRenderer();
    this.#reader.reset();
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

  setVisible(visible: boolean): void {
    this.#assertOpen();
    if (visible === this.#visible) return;
    this.#visible = visible;
    this.#reader.setVisible(visible);
    this.#cancelPrepare();
    this.#preparedWhileHidden = false;
    if (visible) {
      if (this.#needsCanvasResize) {
        this.#canvas?.renderer.resize(this.#cols, this.#rows);
        this.#needsCanvasResize = false;
      }
      if (this.#externalReleased) {
        // 隐藏时释放了外部渲染器的画布：再推一次外观，渲染器按尺寸建回画布并整屏重画。
        this.#externalReleased = false;
        this.#syncExternalRenderer();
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
    if (this.#externalRenderer) {
      // 外部渲染器的画布在 Worker 里：让它释放画布像素（网格留着），显示时再推外观建回来。
      this.#externalRenderer.release();
      this.#externalReleased = true;
      return;
    }
    if (!this.#canvas) return;
    this.#cancelPrepare();
    // 宽高置零即释放画布的像素缓冲；CSS 尺寸不动。显示时由 renderer.resize 重新分配。
    this.#canvas.element.width = 0;
    this.#canvas.element.height = 0;
    this.#needsCanvasResize = true;
    this.#forceFull = true;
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
    const renderer = this.#canvas?.renderer;
    if (next.fontFamily !== previous.fontFamily) renderer?.setFontFamily(next.fontFamily);
    if (next.fontSize !== previous.fontSize) renderer?.setFontSize(next.fontSize);
    if (next.cursorStyle !== previous.cursorStyle) renderer?.setCursorStyle(next.cursorStyle);
    if (next.cursorBlink !== previous.cursorBlink) renderer?.setCursorBlink(next.cursorBlink);
    if (next.fontFamily !== previous.fontFamily || next.fontSize !== previous.fontSize) {
      this.#input.setFont(next.fontFamily, next.fontSize);
      if (this.#cell) this.#cell = measureCell(next.fontFamily, next.fontSize);
    }
    if (next.theme !== previous.theme && this.#external) {
      // 屏幕镜像按颜色来源保存格子：换主题只换解析用的主题色，内容不动。
      renderer?.setTheme(next.theme);
      this.#external.setColors(modelColors(next.theme));
    } else if (next.theme !== previous.theme) {
      // 格子颜色在写入时由 wasm 按建终端时的调色板定死，换主题只能重建终端状态。
      renderer?.setTheme(next.theme);
      this.#terminal.free();
      this.#terminal = this.#engine.createTerminal(
        this.#cols,
        this.#rows,
        wasmConfig(next.theme, this.#scrollback),
      );
      this.#pointer.reset();
      this.#setOffset(0);
      this.#reader.reset();
    }
    this.#applyTheme();
    renderer?.resize(this.#cols, this.#rows);
    this.#forceFull = true;
    this.#syncExternalRenderer();
    this.#render();
  }

  setSurface(color: string): void {
    this.#assertOpen();
    const next = parseThemeColor(color);
    if (next === this.#surface) return;
    this.#surface = next;
    // 只换渲染器的默认底色：空格子和没有显式底的格子跟着变，画面内容不动。
    this.#applyTheme();
    this.#forceFull = true;
    this.#syncExternalRenderer();
    this.#render();
  }

  #applyTheme() {
    const { theme } = this.#appearance;
    this.#canvas?.renderer.setTheme(
      this.#surface === undefined ? theme : { ...theme, background: this.#surface },
    );
  }

  /** 把外观推给外部渲染器，并按格子度量铺好容器的 CSS 尺寸。 */
  #syncExternalRenderer() {
    const target = this.#externalRenderer;
    if (!target) return;
    const { width, height, baseline } = this.#metrics();
    this.#screen.style.width = `${this.#cols * width}px`;
    this.#screen.style.height = `${this.#rows * height}px`;
    const { theme, fontFamily, fontSize, cursorStyle } = this.#appearance;
    const colors = modelColors(theme);
    target.configure({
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

  /** 把交互图层（选区、链接、滚动条、预编辑、回看历史）推给外部渲染器；与上次一样就不推。 */
  #syncOverlay() {
    const target = this.#externalRenderer;
    if (!target) return;
    const { width, height } = this.#metrics();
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
    target.overlay(next);
  }

  setPrediction(prediction: TerminalPrediction | null): void {
    this.#assertOpen();
    this.#prediction = prediction;
    // 与差分帧同一任务推出：确认回显的那一帧里预测同时撤下，不闪。
    if (this.#externalRenderer && this.#visible) this.#syncOverlay();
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
    this.#cancelPrepare();
    if (this.#frame !== undefined) cancelAnimationFrame(this.#frame);
    this.#root.removeEventListener("mousedown", this.#onMouseDown);
    this.#root.removeEventListener("wheel", this.#onWheel);
    this.#input.element.removeEventListener("focus", this.#onFocusChange);
    this.#input.element.removeEventListener("blur", this.#onFocusChange);
    this.#pointer.dispose();
    this.#reader.dispose();
    this.#input.dispose();
    this.#preeditOverlay?.dispose();
    this.#canvas?.renderer.dispose();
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
    this.#reader.invalidate();
    this.#scheduleRender();
    this.#events.emit("scroll", this.getScroll());
  }

  #handleKey(event: KeyboardEvent): boolean {
    if (this.#shouldHandleKey && !this.#shouldHandleKey(event)) return false;
    if (this.#inputEvents) return this.#handleKeyEvent(event);
    const data = encodeKey(
      {
        applicationCursor: this.#terminal.getMode(1),
        applicationKeypad: this.#terminal.getMode(66),
      },
      event,
    );
    if (data === null) return false;
    this.#events.emit("input", { kind: "key", data, at: event.timeStamp });
    return true;
  }

  /** 语义化按键（SIGO-186）：只说按了什么，`data` 是这次按键打出的字（供提示），编码交给 Host。 */
  #handleKeyEvent(event: KeyboardEvent): boolean {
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
    if (!this.#inputEvents || !this.#pressed.delete(event.code || "Unidentified")) return;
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
    this.#preeditOverlay?.hide();
    this.#syncOverlay();
  }

  #onFocusChange = () => {
    const focused = this.#input.hasFocus();
    if (focused === this.#focused) return;
    this.#focused = focused;
    // 失焦后收不到 keyup：按下的键不再补 release。
    if (!focused) this.#pressed.clear();
    this.#syncExternalRenderer();
    // 实心块盖住的格子要重画，否则换成空心框后底下仍是光标色。
    this.#forceFull = true;
    this.#scheduleRender();
  };

  #onMouseDown = (event: MouseEvent) => {
    // 点进终端一律落到唯一的输入元素；阻止默认行为，免得焦点落到 canvas 或页面上。
    event.preventDefault();
    this.#input.focus();
  };

  #onWheel = (event: WheelEvent) => {
    event.preventDefault();
    const lines = this.#wheel.lines(event, this.#metrics().height, this.#rows);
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
    if (!this.#visible) {
      this.#schedulePrepare();
      return;
    }
    if (this.#frame !== undefined || this.#disposed) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = undefined;
      this.#render();
    });
  }

  /**
   * 隐藏时的预画：输出停下 PREPARE_QUIET_MS 后排进全局空闲队列，画一帧把脏行消化掉，
   * 之后这次隐藏期间不再绘制。切回来时只剩之后变化的行要画，首次显示的窗格不必整屏重画。
   * 持续有输出的隐藏终端一直等不到安静，就一直不画。
   */
  #schedulePrepare() {
    if (this.#disposed || this.#visible || this.#preparedWhileHidden || !this.#retainCanvas) return;
    this.#cancelPrepare();
    this.#prepareTimer = setTimeout(() => {
      this.#prepareTimer = undefined;
      enqueuePrepare(this.#prepare);
    }, PREPARE_QUIET_MS);
  }

  #cancelPrepare() {
    if (this.#prepareTimer !== undefined) clearTimeout(this.#prepareTimer);
    this.#prepareTimer = undefined;
    dequeuePrepare(this.#prepare);
  }

  #prepare = () => {
    if (this.#disposed || this.#visible || this.#preparedWhileHidden || !this.#retainCanvas) return;
    this.#preparedWhileHidden = true;
    if (this.#needsCanvasResize) {
      this.#canvas?.renderer.resize(this.#cols, this.#rows);
      this.#needsCanvasResize = false;
    }
    this.#draw();
  };

  #render() {
    if (this.#disposed) return;
    if (!this.#visible) {
      this.#schedulePrepare();
      return;
    }
    this.#draw();
  }

  #draw() {
    const canvas = this.#canvas;
    if (!canvas) {
      // 画面由外部渲染器在 Worker 里画；主线程只让输入框跟住光标，并把交互图层推过去（光标闪烁也归渲染器）。
      this.#scrollbarOpacity = this.#pointer.scrollbarFrame().opacity;
      this.#placeCaret();
      this.#syncOverlay();
      return;
    }
    const terminal = this.#terminal;
    const scrollback = {
      getScrollbackLength: () => terminal.getScrollbackLength(),
      getScrollbackLine: (offset: number) => terminal.getScrollbackLine(offset),
    };
    const scrollbar = this.#pointer.scrollbarFrame();
    const force = this.#forceFull || scrollbar.repaint;
    this.#forceFull = false;
    canvas.renderer.render(
      frameCells(terminal),
      force,
      this.#offset,
      scrollback,
      scrollbar.opacity,
    );
    this.#placeCaret();
    // 光标闪烁要持续重画；不闪时只在有变化时画。隐藏时不续闪。
    if (this.#appearance.cursorBlink && this.#visible) this.#scheduleRender();
  }

  /** 输入框与预编辑串跟随真实光标（程序隐藏光标时也一样）。 */
  #placeCaret() {
    if (this.#pointer.holdsCaret) return;
    const cursor = this.#terminal.getCursor();
    const { width, height } = this.#metrics();
    this.#input.placeCaret({
      left: cursor.x * width,
      top: (cursor.y + this.#offset) * height,
      width,
      height,
    });
    // 有外部渲染器时预编辑串由它画在光标格（图层），不用 DOM 覆盖层。
    if (this.#preedit && this.#preeditOverlay) {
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
        background: this.#surface ?? this.#appearance.theme.background,
      });
    }
  }
}

/** ghostty-web 渲染器的默认底色与光标色（主题没给时，外部渲染器用同样的值）。 */
const DEFAULT_BACKGROUND = "#1e1e1e";
const DEFAULT_CURSOR = "#ffffff";
/** ghostty-web 渲染器的默认选区色。 */
const DEFAULT_SELECTION_BACKGROUND = "#d4d4d4";
const DEFAULT_SELECTION_FOREGROUND = "#1e1e1e";

/** 隐藏终端停止输出多久后预画一帧。 */
const PREPARE_QUIET_MS = 300;

/** 全部视图共用的预画队列：每次空闲回调只画一个，进入 core 时几十个后台窗格不会挤在同一帧里。 */
const prepareQueue: (() => void)[] = [];
let prepareScheduled = false;

function enqueuePrepare(prepare: () => void) {
  if (!prepareQueue.includes(prepare)) prepareQueue.push(prepare);
  schedulePrepareQueue();
}

function dequeuePrepare(prepare: () => void) {
  const index = prepareQueue.indexOf(prepare);
  if (index >= 0) prepareQueue.splice(index, 1);
}

function schedulePrepareQueue() {
  if (prepareScheduled || !prepareQueue.length) return;
  prepareScheduled = true;
  const run = () => {
    prepareScheduled = false;
    prepareQueue.shift()?.();
    schedulePrepareQueue();
  };
  // WebKit 没有 requestIdleCallback：退回下一轮宏任务。
  if (typeof requestIdleCallback === "function") requestIdleCallback(run, { timeout: 1000 });
  else setTimeout(run, 16);
}
