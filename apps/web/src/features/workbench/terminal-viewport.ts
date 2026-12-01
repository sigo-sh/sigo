import type { TerminalHistoryScrollBlock, TerminalView } from "@sigo/terminal-view";

export type TerminalViewportMode = "fit" | "original";
export interface TerminalViewportState {
  original: boolean;
  scaled: boolean;
  reviewing: boolean;
  historyScrollBlocked: TerminalHistoryScrollBlock | undefined;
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
  readonly #onChange: (state: TerminalViewportState) => void;
  readonly #observer: ResizeObserver;
  readonly #unsubscribe: () => void;
  #mode: TerminalViewportMode;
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

  constructor(
    viewport: HTMLElement,
    host: HTMLElement,
    terminal: TerminalView,
    mode: TerminalViewportMode,
    onChange: (state: TerminalViewportState) => void,
  ) {
    const content = host.parentElement;
    if (!content) throw new Error("终端画面缺少滚动内容容器。");
    this.#viewport = viewport;
    this.#host = host;
    this.#content = content;
    this.#terminal = terminal;
    this.#mode = mode;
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

  setMode(mode: TerminalViewportMode): void {
    this.#mode = mode;
    this.#layout();
  }

  latest(): void {
    this.#following = true;
    this.#terminal.scrollTo(0);
    this.#layout();
    this.#viewport.focus({ preventScroll: true });
  }

  dispose(): void {
    if (this.#frame !== undefined) cancelAnimationFrame(this.#frame);
    this.#unsubscribe();
    this.#observer.disconnect();
    this.#viewport.removeEventListener("scroll", this.#onScroll);
    this.#viewport.removeEventListener("wheel", this.#onWheel);
  }

  #lineHeight(): number {
    return this.#terminal.cellSize.height * this.#scale;
  }

  #padding(): number {
    return Number.parseFloat(getComputedStyle(this.#content).paddingLeft) || 0;
  }

  #layout(): void {
    const viewport = this.#viewport;
    if (!viewport.clientWidth || !viewport.clientHeight) return;
    const terminal = this.#terminal;
    const padding = this.#padding();
    const width = terminal.cols * terminal.cellSize.width;
    const height = terminal.rows * terminal.cellSize.height;
    const fit = Math.min(
      1,
      Math.max(1, viewport.clientWidth - padding * 2) / width,
      Math.max(1, viewport.clientHeight - padding * 2) / height,
    );
    const previousLine = this.#lastLineHeight || this.#lineHeight();
    // display:none 的保留标签可能由浏览器把 scrollTop 临时归零；使用上次确认过的阅读位置。
    const previousTop = this.#targetTop;
    const previousHistory = this.#history;
    const { offset, scrollbackLength } = terminal.getScroll();
    const historyScrollBlocked = terminal.historyScrollBlocked;
    this.#scale = this.#mode === "fit" ? fit : 1;
    this.#history = scrollbackLength;
    if (this.#historyScrollBlocked !== historyScrollBlocked) {
      if (historyScrollBlocked) this.#following = true;
      this.#historyScrollBlocked = historyScrollBlocked;
    }
    const line = this.#lineHeight();
    this.#lastLineHeight = line;
    const historyHeight = this.#history * line;
    const screenHeight = Math.max(viewport.clientHeight, height * this.#scale + padding * 2);
    this.#content.style.height = `${historyHeight + screenHeight}px`;
    this.#content.style.width = `${Math.max(viewport.clientWidth, width * this.#scale + padding * 2)}px`;
    this.#host.style.transform = `scale(${this.#scale})`;

    if (this.#following && offset === 0) {
      this.#targetTop = historyHeight + screenHeight - viewport.clientHeight;
    } else if (previousHistory !== this.#history && !this.#following) {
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
    const commit = () => {
      if (!viewport.clientWidth || !viewport.clientHeight) {
        this.#frame = undefined;
        return;
      }
      // 浏览器可能尚未提交新内容的布局；此时写 scrollTop 会被旧范围夹到 0，不能据此改历史偏移。
      if (viewport.scrollHeight - viewport.clientHeight + 1 < this.#targetTop) {
        this.#frame = requestAnimationFrame(commit);
        return;
      }
      this.#frame = undefined;
      viewport.scrollTop = this.#targetTop;
      this.#updateFrame();
    };
    this.#frame = requestAnimationFrame(commit);
  }

  #updateFrame(): void {
    const viewport = this.#viewport;
    if (!viewport.clientWidth || !viewport.clientHeight) return;
    this.#targetTop = viewport.scrollTop;
    const line = this.#lineHeight();
    const historyHeight = this.#history * line;
    const offset = Math.max(
      0,
      // 缩放后的行高常是分数，浏览器又会把 scrollTop 落在整像素；用 round 容掉不足半行的取整误差，
      // 否则底部差 0.03 行也会被 ceil 放大成回看一整行，画面停在上一行、跟丢新输出。
      Math.min(this.#history, Math.round((historyHeight - viewport.scrollTop) / line)),
    );
    this.#host.style.top = `${this.#padding() + historyHeight - offset * line}px`;
    this.#offset = offset;
    this.#following = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop < 1;
    this.#syncing = true;
    try {
      this.#terminal.scrollTo(offset);
    } finally {
      this.#syncing = false;
    }
    const state = {
      original: this.#mode === "original",
      scaled: this.#scale < 0.999,
      reviewing: !this.#following,
      historyScrollBlocked: this.#historyScrollBlocked,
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
