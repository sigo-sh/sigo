// 终端读屏层（SIGO-188）：画面在 canvas / Worker 里，读屏软件看不到。这里在视图根节点里放一份视觉隐藏的
// DOM：可见行列表（读屏逐行浏览）和 aria-live 播报区（新输出增量播报）。
//
// 更新不进渲染热路径：视图只在内容、滚动、尺寸变化时调 invalidate()，这里用定时器节流（SYNC_MS）后统一读一次
// 文字、只改变了的行；播报再按「安静 QUIET_MS 或最长 MAX_WAIT_MS」合并成一条，刷屏时只报行数和最后一行。
// 隐藏的视图不同步、不播报；重新显示、改尺寸时静默重建基线，不把整屏当新输出读出来。
import type { TerminalModel } from "../model.ts";
import { newOutput, screenLines, viewportLines } from "./screen-text.ts";

/** 内容变化后多久同步一次 DOM 镜像（节流窗口）。 */
export const SYNC_MS = 100;
/** 新输出停下多久后播报。 */
const QUIET_MS = 150;
/** 持续输出时最长攒多久必须播报一次。 */
const MAX_WAIT_MS = 1000;
/** 一条播报最多逐行读出的行数与字数；超出改成摘要。 */
const MAX_LINES = 10;
const MAX_CHARS = 500;
/** 摘要里「最后一行」最多读多少字。 */
const MAX_LAST_CHARS = 200;
/** 播报区保留的最近条数（旧的移除不会被读出，aria-relevant 只含 additions）。 */
const KEEP_ANNOUNCEMENTS = 3;
/** 记下的用户输入（用来去掉回显）最多保留多久、多长。 */
const TYPED_TTL_MS = 2000;
const TYPED_MAX = 256;

export interface ScreenReaderSource {
  terminal(): TerminalModel;
  cols(): number;
  rows(): number;
  offset(): number;
}

const VISUALLY_HIDDEN: Partial<CSSStyleDeclaration> = {
  position: "absolute",
  left: "0",
  top: "0",
  width: "1px",
  height: "1px",
  margin: "-1px",
  padding: "0",
  border: "0",
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  clipPath: "inset(50%)",
  whiteSpace: "nowrap",
  pointerEvents: "none",
};

/** 只留可打印字符；带控制字符（方向键、Ctrl 组合、粘贴括号）的输入不会原样回显，返回空串。 */
function printable(data: string): string {
  // oxlint-disable-next-line no-control-regex -- 判断的就是控制字符
  return /[\u0000-\u001f\u007f]/u.test(data) ? "" : data;
}

function commonPrefix(a: string, b: string): number {
  let index = 0;
  while (index < a.length && index < b.length && a[index] === b[index]) index++;
  return index;
}

export class ScreenReaderLayer {
  readonly #source: ScreenReaderSource;
  readonly #root: HTMLDivElement;
  readonly #list: HTMLDivElement;
  readonly #live: HTMLDivElement;
  #rowTexts: string[] = [];
  /** 上次同步时的屏幕文字与历史长度；null = 下次同步只建基线、不播报。 */
  #baseline: { lines: string[]; scrollback: number } | null = null;
  #needsSnapshot = false;
  #visible = true;
  #syncTimer: ReturnType<typeof setTimeout> | undefined;
  #announceTimer: ReturnType<typeof setTimeout> | undefined;
  #pendingSince = 0;
  #pendingChunks: string[] = [];
  #pendingLines = 0;
  #typed = "";
  #typedAt = 0;

  constructor(parent: HTMLElement, source: ScreenReaderSource) {
    this.#source = source;
    this.#root = document.createElement("div");
    this.#root.dataset["terminalScreenReader"] = "";
    Object.assign(this.#root.style, VISUALLY_HIDDEN);
    this.#list = document.createElement("div");
    this.#list.setAttribute("role", "list");
    this.#list.setAttribute("aria-label", "Terminal output");
    this.#live = document.createElement("div");
    this.#live.setAttribute("aria-live", "polite");
    this.#live.setAttribute("aria-atomic", "false");
    this.#live.setAttribute("aria-relevant", "additions");
    this.#root.append(this.#list, this.#live);
    parent.append(this.#root);
    this.invalidate();
  }

  /** 内容、滚动位置或尺寸变了：节流后同步一次。 */
  invalidate(frame?: "snapshot"): void {
    if (!this.#visible) return;
    // 改尺寸时网格会先清空。完整快照到达时即记住重排后的文字，下一个差分仍须播报。
    if (frame === "snapshot" && (!this.#baseline || this.#needsSnapshot)) {
      this.#baseline = this.#screen();
      this.#needsSnapshot = false;
    }
    if (this.#syncTimer !== undefined) return;
    this.#syncTimer = setTimeout(() => {
      this.#syncTimer = undefined;
      this.#sync();
    }, SYNC_MS);
  }

  /** 屏幕整体换了（改尺寸、重建终端状态）：下次同步静默建基线。 */
  reset(): void {
    this.#baseline = null;
    this.#needsSnapshot = true;
    this.invalidate();
  }

  setVisible(visible: boolean): void {
    if (visible === this.#visible) return;
    this.#visible = visible;
    if (visible) {
      this.reset();
      return;
    }
    // 看不见的窗格不播报：丢掉攒着的播报，显示时重建基线。
    this.#clearTimers();
    this.#pendingChunks = [];
    this.#pendingLines = 0;
  }

  /** 用户打出的字（按键与输入法确认）：回显出来时不再播报，读屏已经读过按键。 */
  noteTyped(data: string): void {
    const text = printable(data);
    if (!text) return;
    const now = performance.now();
    if (now - this.#typedAt > TYPED_TTL_MS) this.#typed = "";
    this.#typed = (this.#typed + text).slice(-TYPED_MAX);
    this.#typedAt = now;
  }

  dispose(): void {
    this.#clearTimers();
    this.#root.remove();
  }

  #clearTimers() {
    if (this.#syncTimer !== undefined) clearTimeout(this.#syncTimer);
    if (this.#announceTimer !== undefined) clearTimeout(this.#announceTimer);
    this.#syncTimer = undefined;
    this.#announceTimer = undefined;
  }

  #screen() {
    const terminal = this.#source.terminal();
    return {
      lines: screenLines(terminal, this.#source.cols(), this.#source.rows()),
      scrollback: terminal.getScrollbackLength(),
    };
  }

  #sync() {
    const terminal = this.#source.terminal();
    const cols = this.#source.cols();
    const rows = this.#source.rows();
    this.#syncRows(viewportLines(terminal, cols, rows, this.#source.offset()));
    const previous = this.#baseline;
    this.#baseline = this.#screen();
    const { lines, scrollback } = this.#baseline;
    if (!previous || previous.lines.length !== lines.length) return;
    const output = newOutput(previous.lines, lines, Math.max(0, scrollback - previous.scrollback));
    if (!output.lines) return;
    if (!this.#pendingLines) this.#pendingSince = performance.now();
    this.#pendingChunks.push(...output.chunks);
    this.#pendingLines += output.lines;
    this.#scheduleAnnounce();
  }

  #syncRows(texts: string[]) {
    const items = this.#list.children;
    while (items.length > texts.length) items[items.length - 1]?.remove();
    while (items.length < texts.length) {
      const item = document.createElement("div");
      item.setAttribute("role", "listitem");
      this.#list.append(item);
    }
    for (const [y, text] of texts.entries()) {
      if (this.#rowTexts[y] === text) continue;
      const item = items[y];
      if (item) item.textContent = text;
    }
    this.#rowTexts = texts;
  }

  #scheduleAnnounce() {
    if (this.#announceTimer !== undefined) clearTimeout(this.#announceTimer);
    const waited = performance.now() - this.#pendingSince;
    const delay = Math.max(0, Math.min(QUIET_MS, MAX_WAIT_MS - waited));
    this.#announceTimer = setTimeout(() => {
      this.#announceTimer = undefined;
      this.#announce();
    }, delay);
  }

  #announce() {
    const chunks = this.#stripEcho(this.#pendingChunks);
    const lines = this.#pendingLines;
    this.#pendingChunks = [];
    this.#pendingLines = 0;
    const message = this.#message(chunks, lines);
    if (!message) return;
    const entry = document.createElement("div");
    entry.textContent = message;
    this.#live.append(entry);
    while (this.#live.children.length > KEEP_ANNOUNCEMENTS) this.#live.firstElementChild?.remove();
  }

  /** 去掉开头与用户输入一致的部分（回显）；对不上就不再等这段输入。 */
  #stripEcho(chunks: readonly string[]): string[] {
    if (performance.now() - this.#typedAt > TYPED_TTL_MS) this.#typed = "";
    const result: string[] = [];
    for (const chunk of chunks) {
      if (!this.#typed) {
        result.push(chunk);
        continue;
      }
      // 行尾空白在读行时去掉了，续写片段可能以提示符后的空格开头（「$」→「$ ls」得到「 ls」）。
      const body = commonPrefix(chunk, this.#typed) ? chunk : chunk.trimStart();
      const echoed = commonPrefix(body, this.#typed);
      this.#typed = echoed ? this.#typed.slice(echoed) : "";
      result.push(body.slice(echoed));
    }
    return result.map((chunk) => chunk.trim()).filter(Boolean);
  }

  #message(chunks: readonly string[], lines: number): string {
    const text = chunks.join("\n");
    if (lines <= MAX_LINES && text.length <= MAX_CHARS) return text;
    const last = (chunks.at(-1) ?? "").slice(0, MAX_LAST_CHARS);
    return last
      ? `${lines} new lines of output, last line: ${last}`
      : `${lines} new lines of output`;
  }
}
