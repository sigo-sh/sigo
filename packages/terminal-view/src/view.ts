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
  TerminalRange,
  TerminalScroll,
  TerminalSearchState,
  TerminalView,
  TerminalViewEvents,
  TerminalViewHost,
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

/** 缓动的时间常数（毫秒）：每帧走完剩余距离的 1 - e^(-dt/τ)。 */
const SMOOTH_TAU_MS = 50;
/** 停在两行之间的最小有效偏移（行）：更小的当作整行，免得多推一行历史。 */
const FRACTION_EPSILON = 0.001;
/** 输出继续时，回看搜索隔这么久重搜一次（Host 侧同一关键词保留已有结果，只补新内容）。 */
const SEARCH_REFRESH_MS = 200;

interface SearchSession {
  readonly query: string;
  total: number;
  matches: readonly TerminalRange[];
  index: number | null;
  /** 防止旧请求的结果盖掉新的。 */
  generation: number;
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
  /** 亚行滚动（SIGO-192）：在 `#offset` 之上再往上滚的行数（0 ≤ fraction < 1）。 */
  #fraction = 0;
  /** 缓动目标（行，`offset + fraction` 口径）；没有动画时为 null。 */
  #scrollTarget: number | null = null;
  #scrollClock = 0;
  readonly #host: TerminalViewHost | undefined;
  #search: SearchSession | null = null;
  #searchTimer: ReturnType<typeof setTimeout> | undefined;
  #searchGeneration = 0;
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
    this.#host = options.host;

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
      fraction: () => this.#fraction,
      setOffset: (offset) => this.#setOffset(offset),
      rows: () => this.#rows,
      cols: () => this.#cols,
      focusInput: () => this.#input.focus(),
      placeCaret: () => this.#placeCaret(),
      requestRender: () => this.#scheduleRender(),
      emitSelection: (text) => this.#events.emit("selection", text),
      emitMouse: (mouse) => this.#events.emit("input", { kind: "mouse", data: "", mouse }),
      gestures: () => this.#host,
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
    const grown = Math.max(0, after - this.#knownScrollback);
    if (this.#offset > 0 || this.#fraction > 0) {
      this.#setOffset(this.#offset + grown, true);
      if (this.#scrollTarget !== null) this.#scrollTarget += grown;
    }
    this.#knownScrollback = after;
    if (this.#search) this.#scheduleSearchRefresh();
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
      fraction: this.#fraction,
      matches: this.#viewportMatches(),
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
    this.#scrollTarget = null;
    this.#setOffset(Math.round(offset));
  }

  async search(query: string): Promise<TerminalSearchState> {
    this.#assertOpen();
    if (!query || !this.#host) {
      this.clearSearch();
      return { query, total: 0, index: null };
    }
    const generation = ++this.#searchGeneration;
    const outcome = await this.#host.search(query);
    if (this.#disposed || generation !== this.#searchGeneration)
      return this.#searchState() ?? { query, total: 0, index: null };
    this.#search = {
      query,
      total: outcome?.total ?? 0,
      matches: outcome?.matches ?? [],
      index: outcome?.matches.length ? 0 : null,
      generation,
    };
    this.#revealMatch();
    return this.#searchChanged();
  }

  searchStep(direction: 1 | -1): TerminalSearchState {
    this.#assertOpen();
    const search = this.#search;
    if (!search || !search.matches.length) return this.#searchState() ?? EMPTY_SEARCH;
    const count = search.matches.length;
    search.index = ((search.index ?? -direction) + direction + count) % count;
    this.#revealMatch();
    return this.#searchChanged();
  }

  clearSearch(): void {
    this.#assertOpen();
    this.#searchGeneration += 1;
    clearTimeout(this.#searchTimer);
    if (!this.#search) return;
    this.#search = null;
    void this.#host?.search("");
    this.#searchChanged();
  }

  #searchState(): TerminalSearchState | null {
    const search = this.#search;
    return search && { query: search.query, total: search.total, index: search.index };
  }

  #searchChanged(): TerminalSearchState {
    const state = this.#searchState() ?? EMPTY_SEARCH;
    if (this.#visible) this.#syncOverlay();
    this.#scheduleRender();
    this.#events.emit("search", state);
    return state;
  }

  /** 当前项不在视口里时滚过去，放在视口中间（Ghostty 的「需要时才滚」）。 */
  #revealMatch() {
    const search = this.#search;
    const match = search?.index !== null && search ? search.matches[search.index] : undefined;
    if (!match) return;
    const scrollback = this.#scrollbackLength();
    const top = scrollback - this.#offset;
    if (match.start.row >= top && match.end.row < top + this.#rows && this.#fraction === 0) return;
    this.#scrollTarget = null;
    this.#setOffset(Math.floor(this.#rows / 2) - match.start.row + scrollback);
  }

  /** 输出继续：隔一会儿按同一关键词重搜，当前项尽量留在同一个匹配上。 */
  #scheduleSearchRefresh() {
    if (this.#searchTimer !== undefined) return;
    this.#searchTimer = setTimeout(() => {
      this.#searchTimer = undefined;
      const search = this.#search;
      if (!search || !this.#host || this.#disposed) return;
      const generation = search.generation;
      const current = search.index !== null ? search.matches[search.index] : undefined;
      void this.#host.search(search.query).then((outcome) => {
        if (
          !outcome ||
          this.#disposed ||
          this.#search !== search ||
          search.generation !== generation
        )
          return;
        search.total = outcome.total;
        search.matches = outcome.matches;
        const kept = current
          ? outcome.matches.findIndex(
              (match) =>
                match.start.row === current.start.row && match.start.col === current.start.col,
            )
          : -1;
        search.index = kept >= 0 ? kept : outcome.matches.length ? 0 : null;
        this.#searchChanged();
      });
    }, SEARCH_REFRESH_MS);
  }

  /** 落在视口里的匹配（视口坐标），当前项单独标出。 */
  #viewportMatches(): { spans: Uint32Array; active: number } | null {
    const search = this.#search;
    if (!search?.matches.length) return null;
    const shift = this.#offset - this.#scrollbackLength();
    const last = this.#rows - 1;
    const words: number[] = [];
    let active = -1;
    search.matches.forEach((match, index) => {
      const startRow = match.start.row + shift;
      const endRow = match.end.row + shift;
      if (endRow < 0 || startRow > last) return;
      if (index === search.index) active = words.length / 4;
      words.push(
        Math.max(0, startRow),
        startRow < 0 ? 0 : match.start.col,
        Math.min(last, endRow),
        endRow > last ? this.#cols - 1 : match.end.col,
      );
    });
    return words.length ? { spans: Uint32Array.from(words), active } : null;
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
    clearTimeout(this.#searchTimer);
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

  /** 整行滚动位置；`keepFraction` 时保留亚行偏移（历史增长下移视口），否则落到整行上。 */
  #setOffset(offset: number, keepFraction = false) {
    const scrollback = this.#scrollbackLength();
    const next = Math.max(0, Math.min(scrollback, offset));
    const fraction = keepFraction && next < scrollback ? this.#fraction : 0;
    if (fraction !== this.#fraction) {
      this.#fraction = fraction;
      this.#scheduleRender();
    }
    if (next === this.#offset) return;
    this.#offset = next;
    this.#pointer.onScroll();
    this.#reader.invalidate();
    this.#scheduleRender();
    this.#events.emit("scroll", this.getScroll());
  }

  /** 平滑滚动的位置（行，离底部；带亚行小数，SIGO-192）。 */
  #position(): number {
    return this.#offset + this.#fraction;
  }

  #setPosition(position: number) {
    const scrollback = this.#scrollbackLength();
    const clamped = Math.max(0, Math.min(scrollback, position));
    let offset = Math.floor(clamped);
    let fraction = clamped - offset;
    if (fraction < FRACTION_EPSILON) fraction = 0;
    else if (fraction > 1 - FRACTION_EPSILON) {
      offset += 1;
      fraction = 0;
    }
    if (offset >= scrollback) fraction = 0;
    this.#setOffset(offset);
    if (fraction !== this.#fraction) {
      this.#fraction = fraction;
      this.#pointer.onScroll();
      this.#scheduleRender();
    }
  }

  /** 滚一段距离（行，正数往历史里滚）：按像素的增量直接跟手，按行 / 按页的缓动过去。 */
  #scrollBy(rows: number, animate: boolean) {
    if (!animate) {
      this.#scrollTarget = null;
      this.#setPosition(this.#position() + rows);
      return;
    }
    const scrollback = this.#scrollbackLength();
    const base = this.#scrollTarget ?? this.#position();
    this.#scrollTarget = Math.max(0, Math.min(scrollback, base + rows));
    this.#scrollClock = performance.now();
    this.#scheduleRender();
  }

  /** 每帧推进缓动；到了就停。 */
  #stepScroll(now: number) {
    const target = this.#scrollTarget;
    if (target === null) return;
    const dt = Math.max(0, now - this.#scrollClock);
    this.#scrollClock = now;
    const position = this.#position();
    const remaining = target - position;
    const next =
      Math.abs(remaining) < 0.01
        ? target
        : position + remaining * (1 - Math.exp(-dt / SMOOTH_TAU_MS));
    this.#setPosition(next);
    if (next === target) this.#scrollTarget = null;
    else this.#scheduleRender();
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
    if (this.#offset > 0 || this.#fraction > 0) {
      this.#scrollTarget = null;
      this.#setOffset(0);
    }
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
    if (!this.#pointer.reportsWheel(event) && !this.#terminal.isAlternateScreen()) {
      // 回看历史（SIGO-192）：按像素平滑滚动。像素增量（触控板、多数浏览器的滚轮）直接跟手，惯性由系统给
      // （macOS 的动量事件）；按行 / 按页的滚轮（Firefox 等）缓动过去。
      const pixels = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL;
      const rows =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? event.deltaY
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? event.deltaY * this.#rows
            : event.deltaY / (this.#cell.height || 1);
      this.#scrollBy(-rows, !pixels);
      return;
    }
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
    this.#frame = requestAnimationFrame((now) => {
      this.#frame = undefined;
      this.#stepScroll(now);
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
      top: (cursor.y + this.#offset + this.#fraction) * height,
      width,
      height,
    });
  }
}

const EMPTY_SEARCH: TerminalSearchState = { query: "", total: 0, index: null };

/** 主题没给时的默认底色、光标色与选区色（沿用 ghostty-web 渲染器的默认值，界面观感不变）。 */
const DEFAULT_BACKGROUND = "#1e1e1e";
const DEFAULT_CURSOR = "#ffffff";
const DEFAULT_SELECTION_BACKGROUND = "#d4d4d4";
const DEFAULT_SELECTION_FOREGROUND = "#1e1e1e";
