import { ScreenReaderLayer } from "./a11y/screen-reader.ts";
import type { TerminalAppearanceUpdate } from "./appearance.ts";
import { Emitter } from "./emitter.ts";
import { buildOverlay } from "./external-overlay.ts";
import { ImageLayer } from "./images.ts";
import type { CreateInputBackend } from "./input/backend.ts";
import { createTextareaBackend } from "./input/textarea-backend.ts";
import type { ExternalTerminalModel, TerminalPrediction } from "./model.ts";
import { PointerController } from "./pointer/controller.ts";
import { metricsOnlyPaint } from "./pointer/paint.ts";
import {
  assertTerminalGrid,
  type TerminalHistoryScrollBlock,
  type TerminalScroll,
  type TerminalSearchState,
  type TerminalView,
  type TerminalViewEvents,
  type TerminalViewSearchOptions,
  type TerminalViewHost,
  type TerminalViewOptions,
} from "./view-api.ts";
import { ViewAppearance } from "./view-appearance.ts";
import { ViewGestures } from "./view-gestures.ts";
import { ViewInput } from "./view-input.ts";
import { ViewLayers } from "./view-layers.ts";
import type { LayerFrame } from "./view-layers.ts";
import { ViewLoop } from "./view-loop.ts";
import { ViewRenderer } from "./view-renderer.ts";
import { ScrollPosition } from "./view-scroll.ts";
import { ViewSearch } from "./view-search.ts";

// 终端视图（ADR-0013 / ADR-0018）：终端状态读终端 Host 的屏幕镜像，画面交给 Worker 里的 Rust 渲染器；视图只管
// 输入、指针、读屏三层，把外观与交互图层推给渲染器（SIGO-187 起没有本地 VT 解析与主线程画布）。
// 职责见 view-input / view-scroll / view-search / view-look / view-renderer / view-layers / view-gestures / view-loop。

export function mountTerminalView(host: HTMLElement, options: TerminalViewOptions): TerminalView {
  return new View(host, options, createTextareaBackend);
}

class View implements TerminalView {
  readonly #events = new Emitter<TerminalViewEvents>();
  readonly #root: HTMLDivElement;
  /** 交给渲染器的容器（画布由渲染器在里面建、换）。指针层按它换算坐标。 */
  readonly #screen: HTMLDivElement;
  readonly #input: ViewInput;
  readonly #pointer: PointerController;
  /** 宿主提供统一的原生滚动区域（SIGO-195）：关掉引擎自己的历史滚轮与滚动条。 */
  readonly #externalScroll: boolean;
  /** 上一次看到的滚动范围和不可回看原因，仅在变化时通知宿主。 */
  #lastScrollback = 0;
  #lastHistoryScrollBlock: TerminalHistoryScrollBlock | undefined;
  /** 屏幕镜像（终端 Host 的差分帧驱动）。 */
  readonly #terminal: ExternalTerminalModel;
  readonly #renderer: ViewRenderer;
  readonly #look: ViewAppearance;
  readonly #gestures: ViewGestures;
  #cols: number;
  #rows: number;
  readonly #host: TerminalViewHost | undefined;
  readonly #scroll: ScrollPosition;
  readonly #search: ViewSearch;
  readonly #layers: ViewLayers;
  readonly #loop: ViewLoop;
  #disposed = false;
  /** 读屏层（SIGO-188）：可见行的隐藏 DOM 镜像与新输出播报，节流更新，不进绘制。 */
  readonly #reader: ScreenReaderLayer;
  /** kitty 图片图层（SIGO-193）：画布上方按格子摆放的图片。 */
  readonly #images: ImageLayer;

  constructor(host: HTMLElement, options: TerminalViewOptions, createInput: CreateInputBackend) {
    assertTerminalGrid(options.cols, options.rows);
    this.#cols = options.cols;
    this.#rows = options.rows;
    this.#externalScroll = options.externalScroll ?? false;
    this.#terminal = options.model;
    this.#host = options.host;
    this.#lastScrollback = this.#scrollbackLength();
    this.#lastHistoryScrollBlock = this.historyScrollBlocked;

    this.#root = document.createElement("div");
    this.#root.dataset["terminalView"] = "";
    Object.assign(this.#root.style, {
      position: "relative",
      width: "max-content",
      height: "max-content",
    } satisfies Partial<CSSStyleDeclaration>);
    this.#screen = document.createElement("div");
    this.#screen.style.display = "block";
    this.#root.append(this.#screen);
    this.#images = new ImageLayer(this.#root, options.allowImagePixels);
    host.append(this.#root);

    this.#input = new ViewInput(
      {
        shouldHandleKey: options.shouldHandleKey,
        allowHostKey: options.allowHostKey,
        legacyEdit: options.legacyEdit,
        legacyEditingAvailable: () =>
          !this.#terminal.screenModesPending && this.#terminal.kittyKeyboardFlags === 0,
        optionMode: options.optionMode,
        optionKey: options.optionKey,
        optionSideObserved: options.optionSideObserved,
        bracketedPaste: () =>
          this.#terminal.screenModesPending ? undefined : this.#terminal.hasBracketedPaste(),
        reportsAllKeys: () => ((this.#terminal.kittyKeyboardFlags ?? 0) & 8) !== 0,
        scrolledBack: () => this.#scroll.scrolledBack,
        returnToBottom: () => {
          this.#scroll.stop();
          this.#scroll.setOffset(0);
        },
        placeCaret: () => this.#placeCaret(),
        overlayChanged: () => this.#layers.publish(this.#layerFrame()),
        emitInput: (input) => this.#events.emit("input", input),
        rejectPaste: (reason) => this.#events.emit("pasteRejected", reason),
        emitFocus: (focused) => this.#events.emit("focus", focused),
        focusChanged: () => {
          if (!this.#loop.visible) return;
          this.#syncRenderer();
          this.#loop.request();
        },
      },
      this.#root,
      options.label ?? "终端输入",
      createInput,
    );
    this.#input.element.tabIndex = options.inputTabIndex ?? 0;

    this.#renderer = new ViewRenderer(options.renderer, this.#screen);
    this.#look = new ViewAppearance(this.#renderer, this.#terminal, options.appearance);
    this.#input.setFont(this.#look.appearance.fontFamily, this.#look.appearance.fontSize);
    options.renderer.attach(this.#screen);
    this.#syncRenderer();

    this.#scroll = new ScrollPosition({
      scrollbackLength: () => this.#scrollbackLength(),
      offsetChanged: () => {
        this.#pointer.onScroll();
        this.#reader.invalidate();
        this.#loop.request();
        this.#events.emit("scroll", this.getScroll());
      },
      fractionChanged: () => {
        this.#pointer.onScroll();
        this.#loop.request();
      },
      requestRender: () => this.#loop.request(),
    });

    this.#pointer = new PointerController({
      root: this.#root,
      canvas: this.#screen,
      input: this.#input.element,
      inputComposing: () => this.#input.isComposing(),
      paint: metricsOnlyPaint(() => this.#look.cell),
      terminal: () => this.#terminal,
      historyScrollbackLength: () => this.#scrollbackLength(),
      offset: () => this.#scroll.offset,
      fraction: () => this.#scroll.fraction,
      setOffset: (offset) => this.#scroll.setOffset(offset),
      rows: () => this.#rows,
      cols: () => this.#cols,
      focusInput: () => this.#input.focus(),
      placeCaret: () => this.#placeCaret(),
      requestRender: () => this.#loop.request(),
      emitSelection: (text) => this.#events.emit("selection", text),
      emitMouse: (mouse) => this.#events.emit("input", { kind: "mouse", data: "", mouse }),
      gestures: () => this.#host,
      externalScroll: this.#externalScroll,
    });

    this.#layers = new ViewLayers(options.renderer, this.#images);
    this.#search = new ViewSearch({
      host: this.#host,
      disposed: () => this.#disposed,
      offset: () => this.#scroll.offset,
      fraction: () => this.#scroll.fraction,
      rows: () => this.#rows,
      cols: () => this.#cols,
      scrollbackLength: () => this.#terminal.getScrollbackLength(),
      jump: (offset) => {
        this.#scroll.stop();
        if (this.#canRevealSearchHistory()) this.#scroll.followScrollback(this.#scrollbackLength());
        this.#scroll.setOffset(offset);
      },
      changed: (state) => {
        if (this.historyScrollBlocked === "enhanced-keyboard") {
          const length = this.#scrollbackLength();
          if (length !== this.#lastScrollback) {
            this.#lastScrollback = length;
            this.#scroll.followScrollback(length);
            this.#events.emit("scroll", this.getScroll());
          }
        }
        if (this.#loop.visible) this.#layers.publish(this.#layerFrame());
        this.#loop.request();
        this.#events.emit("search", state);
      },
    });

    this.#reader = new ScreenReaderLayer(this.#root, {
      terminal: () => this.#terminal,
      cols: () => this.#cols,
      rows: () => this.#rows,
      offset: () => this.#scroll.offset,
    });
    this.#events.on("input", (input) => {
      if (input.kind === "key" || input.kind === "text") this.#reader.noteTyped(input.data);
    });

    this.#gestures = new ViewGestures(this.#root, {
      pointer: this.#pointer,
      scroll: this.#scroll,
      cellHeight: () => this.#look.cell.height,
      rows: () => this.#rows,
      focusInput: () => this.#input.focus(),
      historyScrollBlocked: () => this.historyScrollBlocked,
      wheelArrow: (code) => this.#input.wheelArrow(code),
      externalScroll: this.#externalScroll,
    });
    this.#loop = new ViewLoop({
      disposed: () => this.#disposed,
      step: (now) => this.#scroll.step(now),
      draw: () => this.#draw(),
      configure: () => this.#syncRenderer(true),
      setReaderVisible: (visible) => this.#reader.setVisible(visible),
      releaseCanvas: () => this.#renderer.release(),
      canvasReleased: () => this.#renderer.released,
    });
    this.#loop.request();
  }

  get cols(): number {
    return this.#cols;
  }

  get rows(): number {
    return this.#rows;
  }

  get alternateScreen(): boolean {
    return this.#terminal.isAlternateScreen();
  }

  get historyScrollBlocked(): TerminalHistoryScrollBlock | undefined {
    if (this.#terminal.screenModesPending) return "mode-sync";
    if (this.alternateScreen) return "alternate-screen";
    const flags = this.#terminal.kittyKeyboardFlags;
    if (flags === undefined) return "unknown-keyboard";
    if (flags !== 0) return "enhanced-keyboard";
    return undefined;
  }

  get imageSet(): string {
    return this.#images.imageSet;
  }

  get imageVersion(): number | undefined {
    return this.#images.readyVersion;
  }

  get cellSize(): { readonly width: number; readonly height: number } {
    const { width, height } = this.#look.cell;
    return { width, height };
  }

  refresh(options?: "snapshot" | { readonly frame?: "snapshot"; readonly search?: boolean }): void {
    const { frame, search = true } = options === "snapshot" ? { frame: options } : (options ?? {});
    this.#assertOpen();
    const modePending = this.pasteModePending;
    if (modePending !== (this.#lastHistoryScrollBlock === "mode-sync"))
      this.#events.emit("pasteModePending", modePending);
    const block = this.historyScrollBlocked;
    if ((block === "alternate-screen") !== (this.#lastHistoryScrollBlock === "alternate-screen"))
      this.#search.resetForScreen();
    const scrollback = this.#scrollbackLength();
    const previousOffset = this.#scroll.offset;
    if (block && !this.#canRevealSearchHistory()) {
      this.#scroll.stop();
      this.#scroll.setOffset(0);
    }
    // 回看时按新增历史行数跟进。模式变化时，外部视口即使已经贴底也要更新滚动范围。
    this.#scroll.followScrollback(scrollback);
    if (scrollback !== this.#lastScrollback || block !== this.#lastHistoryScrollBlock) {
      this.#lastScrollback = scrollback;
      this.#lastHistoryScrollBlock = block;
      if (previousOffset === this.#scroll.offset) this.#events.emit("scroll", this.getScroll());
    }
    if (search && this.#search.active) this.#search.scheduleRefresh();
    this.#reader.invalidate(frame);
    if (this.#loop.visible) {
      // 渲染器收到同一份差分帧后自己画：输入框与图层当场跟上（与帧同一任务发出），不等下一帧。
      const layers = this.#layerFrame();
      this.#placeCaret();
      this.#layers.publish(layers, frame === "snapshot");
      this.#layers.syncImages(layers);
    }
    this.#loop.request();
  }

  overlayForGrid(cols: number, rows: number, cursor: { x: number; y: number }, alternate: boolean) {
    const offset = alternate ? 0 : this.#scroll.offset;
    const preedit = this.#input.preedit;
    return buildOverlay({
      terminal: this.#terminal,
      cols,
      rows,
      offset,
      cellWidth: this.cellSize.width,
      cellHeight: this.cellSize.height,
      fraction: alternate ? 0 : this.#scroll.fraction,
      selection: null,
      link: null,
      scrollbarOpacity: 0,
      preedit: preedit ? { value: preedit, col: cursor.x, row: cursor.y + offset } : null,
    });
  }

  resize(cols: number, rows: number): void {
    this.#assertOpen();
    assertTerminalGrid(cols, rows);
    if (cols === this.#cols && rows === this.#rows) return;
    this.#cols = cols;
    this.#rows = rows;
    this.#pointer.reset();
    this.#scroll.setOffset(this.#scroll.offset);
    this.#syncRenderer();
    this.#reader.reset();
    this.#search.scheduleRefresh();
    this.#loop.request();
  }

  get pasteBlocked() {
    return this.#input.pasteBlocked;
  }

  get pasteModePending(): boolean {
    return this.#terminal.screenModesPending === true;
  }

  get pasteMode() {
    return this.#input.pasteMode;
  }

  paste(text: string) {
    this.#assertOpen();
    return this.#input.paste(text);
  }

  tapKey(event: KeyboardEvent): void {
    this.#assertOpen();
    this.#input.tapKey(event);
  }

  setInputEnabled(enabled: boolean): void {
    this.#assertOpen();
    this.#input.setEnabled(enabled);
  }

  focus(): void {
    this.#assertOpen();
    this.#input.focus();
  }

  cancelComposition(): void {
    if (!this.#disposed) this.#input.cancelComposition();
  }

  blur(): void {
    this.#assertOpen();
    this.#input.blur();
  }

  hasFocus(): boolean {
    return !this.#disposed && this.#input.hasFocus();
  }

  isComposing(): boolean {
    return !this.#disposed && this.#input.isComposing();
  }

  resetKeyOwnership(): void {
    if (!this.#disposed) this.#input.resetKeyOwnership();
  }

  setVisible(visible: boolean): void {
    this.#assertOpen();
    if (!visible) this.#search.clear();
    this.#input.setVisible(visible);
    this.#loop.setVisible(visible);
  }

  setRetainCanvas(retain: boolean): void {
    this.#assertOpen();
    this.#loop.setRetainCanvas(retain);
  }

  setAppearance(input: TerminalAppearanceUpdate): void {
    this.#assertOpen();
    const change = this.#look.update(input);
    if (!change.changed) return;
    const { appearance } = this.#look;
    if (change.fontChanged) this.#input.setFont(appearance.fontFamily, appearance.fontSize);
    this.#syncRenderer();
    this.#loop.request();
  }

  setSurface(color: string): void {
    this.#assertOpen();
    // 只换渲染器的默认底色：空格子和没有显式底的格子跟着变，画面内容不动。
    if (this.#look.setSurface(color)) this.#syncRenderer();
  }

  setPrediction(prediction: TerminalPrediction | null): void {
    this.#assertOpen();
    this.#layers.setPrediction(prediction);
    // 与差分帧同一任务推出：确认回显的那一帧里预测同时撤下，不闪。
    if (this.#loop.visible) this.#layers.publish(this.#layerFrame());
  }

  getScroll(): TerminalScroll {
    return { offset: this.#scroll.offset, scrollbackLength: this.#scrollbackLength() };
  }

  scrollTo(offset: number): void {
    this.#assertOpen();
    if (!Number.isFinite(offset)) throw new RangeError(`滚动位置须为有限数：${offset}`);
    this.#scroll.stop();
    this.#scroll.setOffset(Math.round(offset));
  }

  async search(query: string, options?: TerminalViewSearchOptions): Promise<TerminalSearchState> {
    this.#assertOpen();
    return this.#search.search(query, options);
  }

  searchAvailable(): boolean {
    return this.#search.available;
  }

  updateSearchAvailability(): void {
    if (this.#disposed) return;
    this.#search.updateAvailability();
    this.#events.emit("searchAvailability", this.#search.available);
  }

  searchStep(direction: 1 | -1): TerminalSearchState {
    this.#assertOpen();
    return this.#search.step(direction);
  }

  retrySearchPage(): void {
    this.#assertOpen();
    this.#search.retryPage();
  }

  clearSearch(): void {
    this.#assertOpen();
    this.#search.clear();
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
    this.#search.dispose();
    this.#loop.cancel();
    this.#gestures.dispose();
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
    return this.#disposed || (this.historyScrollBlocked && !this.#canRevealSearchHistory())
      ? 0
      : this.#terminal.getScrollbackLength();
  }

  #canRevealSearchHistory(): boolean {
    return this.historyScrollBlocked === "enhanced-keyboard" && (this.#search?.hasMatch ?? false);
  }

  /** 把外观推给渲染器，并按格子度量铺好容器的 CSS 尺寸。`resuming`：显示时重建被释放的画布。 */
  #syncRenderer(resuming = false) {
    this.#look.configure(this.#cols, this.#rows, this.#input.focused, resuming);
  }

  /** 一帧的图层状态。 */
  #layerFrame(): LayerFrame {
    const { selection, link } = this.#pointer.layers();
    return {
      terminal: this.#terminal,
      cols: this.#cols,
      rows: this.#rows,
      cell: this.#look.cell,
      offset: this.#scroll.offset,
      fraction: this.#scroll.fraction,
      selection,
      link,
      preedit: this.#input.preedit,
      matches: this.#search.viewportMatches(),
    };
  }

  /** 每帧：画面由渲染器在 Worker 里画；主线程只让输入框跟住光标，并把交互图层推过去（光标闪烁也归渲染器）。 */
  #draw() {
    if (this.#disposed) return;
    this.#layers.nextScrollbarOpacity(this.#pointer.scrollbarFrame().opacity);
    const frame = this.#layerFrame();
    this.#placeCaret();
    this.#layers.publish(frame);
    this.#layers.syncImages(frame);
  }

  /** 输入框跟随真实光标（程序隐藏光标时也一样）；预编辑串由渲染器画在光标格（图层）。 */
  #placeCaret() {
    this.#input.followCursor(
      this.#terminal.getCursor(),
      this.#look.cell,
      this.#scroll.offset,
      this.#scroll.fraction,
      this.#pointer.holdsCaret,
    );
  }
}
