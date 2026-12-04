import type { TerminalHistoryScrollBlock, TerminalView } from "@sigo/terminal-view";
import { RECENT_SCROLLBACK_LINES } from "@sigo/terminal-vt/vt";

export type TerminalViewportMode = "fit" | "original";
export type HistoryScrollAction =
  | "scroll-page-up"
  | "scroll-page-down"
  | "scroll-top"
  | "scroll-bottom";
/** 本地屏幕（`attachScreen`）提供的历史行定位：行号与稳定序号互换、读历史行文字、在缓存历史里找一段文字。 */
interface HistoryRows {
  sequenceOfRow(row: number): number;
  rowOfSequence(sequence: number): number;
  scrollbackText(offset: number): string | undefined;
  findCachedHistoryRow(fragment: string): number | undefined;
}
export type AttachTerminalViewport = (
  view: TerminalView,
  historyRows: HistoryRows,
  ownsGrid: () => boolean,
) =>
  | {
      /**
       * 列数要变（重排）前调：记住正在读的历史文字，返回的回调在新宽度的历史页到了之后把它放回原来的视口行。
       * 回调返回 true 表示已放回或不必再试（回到最新、用户自己滚开了）；false 表示页还没到，下一帧再试。
       */
      rememberReflow(cols: number): (() => boolean) | undefined;
      commitGrid(original: boolean): void;
      /** 本地画面跟上了一帧（含历史页到达）：回看中还没记下正在读的文字时补记。 */
      historySynced(): void;
      /** 窗格刚从隐藏变为可见：同步排版并定位（同一任务里画布就按它的位置画）。 */
      reveal(): void;
      dispose(): void;
    }
  | undefined;

const terminalViews = new WeakMap<HTMLElement, TerminalView>();

/** 终端至少显示两个整格，按原字号保留内边距及原生滚动条的占位。 */
export function minimumViewportSize(viewport: HTMLElement, vertical: boolean): number {
  const terminal = terminalViews.get(viewport);
  if (!terminal) return 0;
  const content = viewport.querySelector(".terminal-scroll-content");
  const padding = content ? Number.parseFloat(getComputedStyle(content).paddingLeft) : 0;
  const gutter = vertical
    ? viewport.offsetHeight - viewport.clientHeight
    : viewport.offsetWidth - viewport.clientWidth;
  return Math.ceil(
    padding * 2 + gutter + 2 * (vertical ? terminal.cellSize.height : terminal.cellSize.width),
  );
}

export interface TerminalViewportState {
  original: boolean;
  canFit: boolean;
  reviewing: boolean;
  historyScrollBlocked: TerminalHistoryScrollBlock | undefined;
  canScrollUp: boolean;
  canScrollDown: boolean;
  /**
   * 已在本地历史最顶上（SIGO-287）：有历史时滚到了顶；没有历史时在顶上又往上滚了一下。
   * 本地 VT 路径据此显示历史顶端的边界提示（SIGO-301）。
   */
  atHistoryTop: boolean;
  /**
   * 本地历史已满上限（SIGO-301）：引擎只在超过上限时裁最旧的行，行数没到上限就一行没裁过，
   * 顶端是挂载时 core 给的最早一行；到了上限，更早的输出可能已被裁掉。
   */
  historyTrimmed: boolean;
}

/**
 * 把历史和当前屏幕投影到同一个原生滚动区域。只保留一屏 canvas，历史行由终端按需绘制；
 * 缩放、平移都只发生在本地，不调用 resize、不发送输入。PTY 行列仍由接管流程决定。
 */
export class TerminalViewport {
  readonly #viewport: HTMLElement;
  readonly #host: HTMLElement;
  readonly #content: HTMLElement;
  readonly #terminal: TerminalView;
  readonly #historyRows: HistoryRows;
  readonly #ownsGrid: () => boolean;
  readonly #onChange: (state: TerminalViewportState) => void;
  readonly #observer: ResizeObserver;
  readonly #unsubscribe: () => void;
  #original: boolean;
  #canFit = false;
  #scale = 1;
  #lastLineHeight = 0;
  #history = 0;
  #offset = 0;
  #following = true;
  #historyScrollBlocked: TerminalHistoryScrollBlock | undefined;
  #syncing = false;
  #state = "";
  #frame: number | undefined;
  #targetTop = 0;
  #pendingHistoryPosition = false;
  #pendingHistoryAnchor: { sequence: number; fraction: number } | undefined;
  /** 在顶上还往上滚过（没有可滚的历史时也算到顶）。往下滚或回到最新时清掉。 */
  #pulledTop = false;
  /** 最近一次排版给滚动内容定的高度。 */
  #contentHeight = 0;
  /**
   * 上次定位时正在读的第一行历史文字（只在回看时记）。重排的通知可能晚于画面换成新宽度（缓存那时已作废），
   * 所以在旧宽度下随时记好，重排时直接用。
   */
  #reading: { text: string; index: number; top: number; cols: number } | undefined;

  constructor(
    viewport: HTMLElement,
    host: HTMLElement,
    terminal: TerminalView,
    fittedScale: number | undefined,
    onChange: (state: TerminalViewportState) => void,
    historyRows: HistoryRows,
    ownsGrid: () => boolean,
  ) {
    this.#ownsGrid = ownsGrid;
    const content = host.closest<HTMLElement>(".terminal-scroll-content");
    if (!content) throw new Error("Terminal view is missing scroll content container.");
    this.#viewport = viewport;
    this.#host = host;
    this.#content = content;
    this.#terminal = terminal;
    this.#historyRows = historyRows;
    terminalViews.set(viewport, terminal);
    this.#original = fittedScale === undefined;
    this.#scale = fittedScale ?? 1;
    this.#onChange = onChange;
    this.#unsubscribe = terminal.on("scroll", () => {
      if (!this.#syncing) this.#layout();
    });
    this.#observer = new ResizeObserver(() => this.#layout());
    this.#observer.observe(viewport);
    this.#observer.observe(host);
    viewport.addEventListener("scroll", this.#onScroll);
    viewport.addEventListener("wheel", this.#onWheel, { passive: false });
    this.#layout();
  }

  setMode(mode: TerminalViewportMode): number | undefined {
    this.#original = mode === "original";
    this.#scale = this.#original ? 1 : this.#fitScale();
    this.#layout();
    return this.#original ? undefined : this.#scale;
  }

  /** 重排前记住可见历史文字。新页已到且能唯一匹配时把文字放回原来的视口行。 */
  rememberReflow(cols: number): (() => boolean) | undefined {
    const reading = this.#reading;
    if (this.#following || cols === reading?.cols || reading?.cols !== this.#terminal.cols) return;
    const { text, index, top } = reading;
    const first = Math.floor(top);
    const fragment = Array.from(text).slice(0, Math.min(cols, 32)).join("");
    return () => {
      if (this.#following || Math.abs(this.#viewport.scrollTop / this.#lineHeight() - top) > 1)
        return true;
      const matched = this.#historyRows.findCachedHistoryRow(fragment);
      if (matched === undefined) return false;
      const row = Math.max(0, matched - index);
      this.#pendingHistoryPosition = true;
      this.#pendingHistoryAnchor = {
        sequence: this.#historyRows.sequenceOfRow(row),
        fraction: top - first,
      };
      this.#layout();
      return true;
    };
  }

  /** 回看时记下视口里第一行有字的历史（文字、在视口里的行、滚动位置），供重排后放回。 */
  #rememberReading(): void {
    if (this.#following) {
      this.#reading = undefined;
      return;
    }
    const line = this.#lineHeight();
    const top = this.#viewport.scrollTop / line;
    const first = Math.floor(top);
    const count = Math.min(
      this.#terminal.rows,
      Math.ceil(this.#viewport.clientHeight / line),
      this.#history - first,
    );
    for (let index = 0; index < count; index++) {
      const text = this.#historyRows.scrollbackText(first + index)?.trim();
      if (!text) continue;
      this.#reading = { text, index, top, cols: this.#terminal.cols };
      return;
    }
    // 这一屏的历史页还没到：留着上一次记的（同一宽度下仍可用）。
    if (this.#reading && this.#reading.cols !== this.#terminal.cols) this.#reading = undefined;
  }

  commitGrid(): void {
    this.#layout();
  }

  historySynced(): void {
    if (!this.#following && this.#reading?.cols !== this.#terminal.cols) this.#rememberReading();
  }

  /**
   * 窗格刚从隐藏变为可见（就地切场景，SIGO-290）：隐藏时没排过版，滚动位置也被浏览器归零；这里在同一个任务里
   * 排版并定位，不等下一帧，画布这一帧量到的画面原点就是对的。
   */
  reveal(): void {
    if (this.#frame !== undefined) cancelAnimationFrame(this.#frame);
    this.#frame = undefined;
    this.#layout(true);
  }

  #fitScale(): number {
    const { clientWidth, clientHeight } = this.#viewport;
    const { cols, rows, cellSize } = this.#terminal;
    const padding = this.#padding() * 2;
    return Math.min(
      1,
      Math.max(1, clientWidth - padding) / (cols * cellSize.width),
      Math.max(1, clientHeight - padding) / (rows * cellSize.height),
    );
  }

  latest(): void {
    this.#pulledTop = false;
    this.#pendingHistoryPosition = false;
    this.#pendingHistoryAnchor = undefined;
    this.#following = true;
    this.#terminal.scrollTo(0);
    this.#layout();
    this.#viewport.focus({ preventScroll: true });
  }

  canScrollHistory(action: HistoryScrollAction): boolean {
    return this.#historyScrollTarget(action) !== undefined;
  }

  scrollHistory(action: HistoryScrollAction): false | void {
    const next = this.#historyScrollTarget(action);
    if (next === undefined) return false;
    // 模式帧已经更新了历史，即使浏览器还没提交位置，下一帧也用刚算出的阅读点。
    if (this.#frame !== undefined) {
      this.#targetTop = next;
      this.#following = this.#bottom() - next < 1;
      this.#pendingHistoryPosition = true;
      const position = next / this.#lineHeight();
      const row = Math.floor(position);
      this.#pendingHistoryAnchor = this.#following
        ? undefined
        : { sequence: this.#historyRows.sequenceOfRow(row), fraction: position - row };
      return;
    }
    const top = this.#viewport.scrollTop;
    this.#viewport.scrollTop = next;
    if (this.#viewport.scrollTop === top) return false;
    this.#updateFrame();
  }

  #historyScrollTarget(action: HistoryScrollAction): number | undefined {
    const terminal = this.#terminal;
    if (terminal.historyScrollBlocked || terminal.getScroll().scrollbackLength === 0) return;
    const viewport = this.#viewport;
    if (!viewport.clientWidth || !viewport.clientHeight) return;
    const bottom = this.#bottom();
    const top =
      this.#frame === undefined ? viewport.scrollTop : Math.min(this.#pendingTop(), bottom);
    const line = this.#lineHeight();
    const visibleRows = Math.min(
      terminal.rows,
      Math.floor((viewport.clientHeight - this.#padding() * 2 + 0.01) / line),
    );
    const page = Math.max(1, visibleRows - 1) * line;
    const next = {
      "scroll-page-up": Math.max(0, top - page),
      "scroll-page-down": Math.min(bottom, top + page),
      "scroll-top": 0,
      "scroll-bottom": bottom,
    }[action];
    if (Math.abs(next - top) >= 1) return next;
  }

  #pendingTop(): number {
    const anchor = this.#pendingHistoryAnchor;
    if (!anchor) return this.#targetTop;
    const row = this.#historyRows.rowOfSequence(anchor.sequence);
    return row < 0 ? 0 : (row + anchor.fraction) * this.#lineHeight();
  }

  dispose(): void {
    if (this.#frame !== undefined) cancelAnimationFrame(this.#frame);
    terminalViews.delete(this.#viewport);
    this.#unsubscribe();
    this.#observer.disconnect();
    this.#viewport.removeEventListener("scroll", this.#onScroll);
    this.#viewport.removeEventListener("wheel", this.#onWheel);
  }

  /**
   * 最底的滚动位置，按排版定的内容高度算，不读 scrollHeight：拆分、拖分隔线时窗格先变小，画布宿主要等舞台
   * 这一帧稍后重排才跟上，这期间 scrollHeight 还按旧尺寸撑着，用它会把停在最底的视口误判成回看。
   */
  #bottom(): number {
    return Math.max(0, this.#contentHeight - this.#viewport.clientHeight);
  }

  #lineHeight(): number {
    return this.#terminal.cellSize.height * this.#scale;
  }

  #padding(): number {
    return Number.parseFloat(getComputedStyle(this.#content).paddingLeft) || 0;
  }

  #layout(immediate = false): void {
    const viewport = this.#viewport;
    if (!viewport.clientWidth || !viewport.clientHeight) return;
    const terminal = this.#terminal;
    const padding = this.#padding();
    const width = terminal.cols * terminal.cellSize.width;
    const height = terminal.rows * terminal.cellSize.height;
    const previousLine = this.#lastLineHeight || this.#lineHeight();
    // display:none 的保留标签可能由浏览器把 scrollTop 临时归零；使用上次确认过的阅读位置。
    const previousTop = this.#targetTop;
    const previousHistory = this.#history;
    const { offset, scrollbackLength } = terminal.getScroll();
    const historyScrollBlocked = terminal.historyScrollBlocked;
    this.#history = scrollbackLength;
    if (this.#historyScrollBlocked !== historyScrollBlocked) {
      if (historyScrollBlocked) {
        this.#following = true;
        this.#pendingHistoryPosition = false;
        this.#pendingHistoryAnchor = undefined;
      }
      this.#historyScrollBlocked = historyScrollBlocked;
    }
    const line = this.#lineHeight();
    this.#lastLineHeight = line;
    const historyHeight = this.#history * line;
    // 本端持有网格（或接管已发出）时，待重排的旧画面从原点裁切；多出的像素不计入“跟随最新”的原生滚动距离。
    // 网格马上会跟窗格一样大，这时不提供「完整画面」（接管 reflow 前一刻的大网格不算放不下）。
    const clipScreen = this.#original && this.#following && this.#ownsGrid();
    this.#canFit = !clipScreen && this.#fitScale() < 1;
    const screenHeight = clipScreen
      ? viewport.clientHeight
      : Math.max(viewport.clientHeight, height * this.#scale + padding * 2);
    this.#contentHeight = historyHeight + screenHeight;
    this.#content.style.height = `${this.#contentHeight}px`;
    const screenWidth = clipScreen
      ? viewport.clientWidth
      : Math.max(viewport.clientWidth, width * this.#scale + padding * 2);
    this.#content.style.width = `${screenWidth}px`;
    this.#host.style.transform = `scale(${this.#scale})`;

    if (this.#following && (offset === 0 || this.#pendingHistoryPosition)) {
      this.#targetTop = historyHeight + screenHeight - viewport.clientHeight;
    } else if (
      this.#pendingHistoryPosition ||
      (previousHistory !== this.#history && !this.#following)
    ) {
      // 新输出已由引擎保留阅读锚点；当前屏幕只露一部分时也保持同一位置，不自动追光标。
      this.#targetTop = (previousTop / previousLine) * line;
    } else if (offset !== this.#offset || previousLine !== line) {
      this.#targetTop =
        offset === 0
          ? historyHeight + screenHeight - viewport.clientHeight
          : historyHeight - offset * line;
    } else {
      this.#targetTop = previousTop;
    }
    this.#targetTop = Math.max(
      0,
      Math.min(historyHeight + screenHeight - viewport.clientHeight, this.#targetTop),
    );
    // 先提交虚拟内容高度，再在下一帧定位；不能拿旧的 scrollHeight 夹断新历史的目标位置。
    if (this.#frame !== undefined) return;
    const { clientWidth: laidWidth, clientHeight: laidHeight } = viewport;
    const commit = () => {
      if (!viewport.clientWidth || !viewport.clientHeight) {
        this.#frame = undefined;
        return;
      }
      // 排版之后、这一帧之前窗格又变了大小（拆分、拖分隔线；rAF 先于 ResizeObserver 回调）：目标位置是按旧尺寸
      // 算的，直接写会把「跟随最新」误判成回看。按新尺寸重排并当场定位。
      if (viewport.clientWidth !== laidWidth || viewport.clientHeight !== laidHeight) {
        this.#frame = undefined;
        this.#layout(true);
        return;
      }
      // 浏览器可能尚未提交新内容的布局；此时写 scrollTop 会被旧范围夹到 0，不能据此改历史偏移。
      if (viewport.scrollHeight - viewport.clientHeight + 1 < this.#targetTop) {
        this.#frame = requestAnimationFrame(commit);
        return;
      }
      this.#frame = undefined;
      viewport.scrollTop = this.#pendingTop();
      this.#updateFrame();
    };
    if (immediate || (clipScreen && previousHistory > this.#history)) {
      // 重排会一次删掉数千像素的历史。在同一轮布局把滚动范围与跟随位置一起交给合成器。
      commit();
    } else this.#frame = requestAnimationFrame(commit);
  }

  #updateFrame(): void {
    const viewport = this.#viewport;
    if (!viewport.clientWidth || !viewport.clientHeight) return;
    this.#pendingHistoryPosition = false;
    this.#pendingHistoryAnchor = undefined;
    this.#targetTop = viewport.scrollTop;
    const line = this.#lineHeight();
    const historyHeight = this.#history * line;
    const offset = Math.max(
      0,
      // 缩放后的行高常是分数，浏览器又会把 scrollTop 落在整像素；用 round 容掉不足半行的取整误差，
      // 否则底部差 0.03 行也会被 ceil 放大成回看一整行，画面停在上一行、跟丢新输出。
      Math.min(this.#history, Math.round((historyHeight - viewport.scrollTop) / line)),
    );
    this.#offset = offset;
    this.#following = this.#bottom() - viewport.scrollTop < 1;
    this.#rememberReading();
    const pinned = this.#following && this.#original && this.#ownsGrid();
    this.#host.style.top = pinned
      ? "0px"
      : `${historyHeight - offset * line - viewport.scrollTop}px`;
    this.#syncing = true;
    try {
      this.#terminal.scrollTo(offset);
    } finally {
      this.#syncing = false;
    }
    const state = {
      original: this.#original,
      canFit: this.#canFit,
      reviewing: !this.#following,
      historyScrollBlocked: this.#historyScrollBlocked,
      canScrollUp: !this.#historyScrollBlocked && this.#history > 0 && viewport.scrollTop >= 1,
      canScrollDown: !this.#historyScrollBlocked && this.#history > 0 && !this.#following,
      atHistoryTop:
        !this.#historyScrollBlocked &&
        viewport.scrollTop < 1 &&
        (this.#pulledTop || (this.#history > 0 && !this.#following)),
      historyTrimmed: this.#history >= RECENT_SCROLLBACK_LINES,
    };
    const key = JSON.stringify(state);
    if (key === this.#state) return;
    this.#state = key;
    this.#onChange(state);
  }

  #onScroll = (): void => {
    if (this.#frame !== undefined) return;
    this.#updateFrame();
  };

  #onWheel = (event: WheelEvent): void => {
    // 程序已处理的滚轮绝不再移动本地视口。Shift 始终留给本地平移，不在边界换职责。
    if (event.defaultPrevented || event.ctrlKey) return;
    const viewport = this.#viewport;
    if (!event.shiftKey && !this.#historyScrollBlocked) {
      const pulled =
        event.deltaY < 0 && viewport.scrollTop < 1 ? true : event.deltaY > 0 ? false : undefined;
      if (pulled !== undefined && pulled !== this.#pulledTop) {
        this.#pulledTop = pulled;
        this.#updateFrame();
      }
    }
    const factor =
      event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? this.#lineHeight()
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? viewport.clientHeight
          : 1;
    if (event.shiftKey) {
      event.preventDefault();
      if (this.#historyScrollBlocked && viewport.scrollHeight > viewport.clientHeight)
        viewport.scrollTop += event.deltaY * factor;
      else viewport.scrollLeft += (event.deltaX || event.deltaY) * factor;
    } else if (this.#historyScrollBlocked && Math.abs(event.deltaY) >= Math.abs(event.deltaX)) {
      event.preventDefault();
    }
  };
}
