// 主线程读屏幕 SAB 的终端状态（ADR-0028，SIGO-285）：给终端视图的输入层、指针层与读屏层用。
// 画面不走这里（渲染 worker 自己读同一块 SAB）；这里只在主线程按需读模式位、光标和可见行文字。
// 回看历史不在 SAB 里（SIGO-283）：历史行数读 SAB，内容按页向解析 worker 要（HistoryCache，SIGO-287），
// 视图回看时交给渲染器的历史行从这里取。
import type { ExternalTerminalModel, TerminalCell, TerminalModelColors } from "@sigo/terminal-view";
import type { KeyModes, MouseModes } from "@sigo/terminal-vt/input";
import {
  CELL_WORDS,
  CURSOR,
  INFO,
  KEY_FLAGS,
  STYLE,
  TRACKED_MODES,
  type RowExtras,
  type RowLink,
  type TrackedMode,
} from "@sigo/terminal-vt/layout";
import { ScreenReader } from "@sigo/terminal-vt/screen";
import { RECENT_SCROLLBACK_LINES } from "@sigo/terminal-vt/vt";

import { HistoryCache, type HistoryPage } from "./history-cache.ts";

const XTERM_16 = [
  0x000000, 0xcd0000, 0x00cd00, 0xcdcd00, 0x0000ee, 0xcd00cd, 0x00cdcd, 0xe5e5e5, 0x7f7f7f,
  0xff0000, 0x00ff00, 0xffff00, 0x5c5cff, 0xff00ff, 0x00ffff, 0xffffff,
];

function cubeStep(value: number): number {
  return value === 0 ? 0 : 55 + value * 40;
}

/** 256 色调色板的 16–255：6×6×6 色立方加 24 级灰（xterm 标准）。 */
function extendedColor(index: number): number {
  if (index >= 232) {
    const level = 8 + (index - 232) * 10;
    return (level << 16) | (level << 8) | level;
  }
  const cube = index - 16;
  return (
    (cubeStep(Math.floor(cube / 36)) << 16) |
    (cubeStep(Math.floor(cube / 6) % 6) << 8) |
    cubeStep(cube % 6)
  );
}

const BLANK_CELL: TerminalCell = {
  codepoint: 0,
  fg_r: 0,
  fg_g: 0,
  fg_b: 0,
  bg_r: 0,
  bg_g: 0,
  bg_b: 0,
  flags: 0,
  width: 1,
  hyperlink_id: 0,
  grapheme_len: 0,
};

/** 一个模型最多记住的不同链接目标。 */
const MAX_LINKS = 4096;

/** SAB 里的宽度（0 窄、1 宽、2 宽字尾格、3 行尾占位）→ 视图的宽度（0 尾格、1 窄、2 宽）。 */
const WIDTHS = [1, 2, 0, 1] as const;

export class ScreenModel implements ExternalTerminalModel {
  #reader: ScreenReader;
  #colors: TerminalModelColors = {};
  #changed = new Set<number>();
  #full = true;
  #cols = 1;
  #rows = 1;
  /** 最近一次读到的 info（ScreenReader 每次读都写进同一个数组）。 */
  #lastInfo: Uint32Array = new Uint32Array(32);
  /** OSC 8 链接目标 ↔ 本模型里的编号（格子 `hyperlink_id`，从 1 起）；同一目标同一编号。 */
  readonly #linkIds = new Map<string, number>();
  readonly #links: string[] = [];
  #frame = 0;
  /** 屏幕缓冲换过几块（帧号随新缓冲从头数）。 */
  #buffers = 0;
  readonly #history: HistoryCache;
  /** 上次 sync 之后读到过变化（或历史页到了），下一次 sync 报出。 */
  #unreported = false;

  constructor(
    buffer: SharedArrayBuffer,
    fetchHistory?: (start: number, count: number) => Promise<HistoryPage>,
  ) {
    this.#reader = new ScreenReader(buffer);
    this.#history = new HistoryCache({
      fetch: fetchHistory ?? (() => Promise.reject(new Error("没有历史来源"))),
      arrived: () => {
        this.#unreported = true;
        this.#full = true;
      },
      trimFrom: RECENT_SCROLLBACK_LINES,
    });
    this.#read();
  }

  /** 屏幕换了一块 SAB（超出容量、解析 worker 重建）：从整屏读起，历史缓存作废。 */
  replace(buffer: SharedArrayBuffer): void {
    this.#reader = new ScreenReader(buffer);
    this.#buffers += 1;
    // 新缓冲的帧号从头数：下一次读一定当作新帧，历史行数跟上。
    this.#frame = -1;
    this.#full = true;
    this.#history.clear();
    this.#read();
  }

  /**
   * 这一帧的标识（缓冲序号 + 帧号）：搜索结果带着读取时的帧号，套到画面上前核对还是不是同一帧（SIGO-287）。
   */
  screenStamp(): { readonly buffer: number; readonly frame: number } {
    return { buffer: this.#buffers, frame: this.#frame };
  }

  /** 先跟上 SAB（不报变化，留给下一次 sync）：要把别处读到的坐标套到当前画面前用。 */
  catchUp(): void {
    this.#read();
  }

  /**
   * 读一次 SAB，返回上次调用以来有没有变化（新行、尺寸、光标、历史页到了）。读模式位、光标等成员时也会顺带读 SAB，
   * 那些读到的变化留到这里一并报出，调用方（每帧跟进画面的循环）不会漏掉刷新。
   */
  sync(): boolean {
    this.#read();
    const changed = this.#unreported;
    this.#unreported = false;
    return changed;
  }

  /** 读一次 SAB；写者正在写时什么都不做，下一次再读。 */
  #read(): void {
    const snapshot = this.#reader.read();
    if (!snapshot) return;
    const advanced = snapshot.frame !== this.#frame;
    this.#frame = snapshot.frame;
    this.#lastInfo = snapshot.info;
    const resized = snapshot.cols !== this.#cols || snapshot.rows !== this.#rows;
    this.#cols = Math.max(1, snapshot.cols);
    this.#rows = Math.max(1, snapshot.rows);
    if (resized) this.#full = true;
    for (const y of snapshot.changedRows) this.#changed.add(y);
    if (advanced && !snapshot.info[INFO.altScreen])
      this.#history.observe(
        snapshot.info[INFO.scrollback] ?? 0,
        this.#cols,
        snapshot.changedRows.length > 0,
      );
    if (resized || snapshot.changedRows.length > 0) this.#unreported = true;
  }

  get cols(): number {
    return this.#cols;
  }

  /** 先读一次 SAB（变了的行记进脏行，不丢），再取 info 槽位：按键编码要此刻的模式。 */
  #info(slot: number): number {
    this.#read();
    return this.#lastInfo[slot] ?? 0;
  }

  get kittyKeyboardFlags(): number {
    return this.#info(INFO.kitty);
  }

  readonly screenModesPending = false;

  /** 按键编码要的终端状态（一次读 SAB，各项同一帧）。 */
  keyModes(): KeyModes {
    const modes = this.modes();
    const on = (mode: TrackedMode) => (modes & (1 << TRACKED_MODES.indexOf(mode))) !== 0;
    return {
      cursorKeys: on(1),
      keypad: on(66),
      kittyFlags: this.#lastInfo[INFO.kitty] ?? 0,
      modifyOtherKeys2: ((this.#lastInfo[INFO.keyFlags] ?? 0) & KEY_FLAGS.modifyOtherKeys2) !== 0,
      altEscPrefix: on(1036),
      backarrow: on(67),
      ignoreKeypadWithNumlock: on(1035),
    };
  }

  /**
   * 鼠标上报的模式与格式。格式在 Ghostty 里是一个字段（最后开的那个算）；SAB 只有各模式的开关，
   * 同时开着时按 1016 > 1006 > 1015 > 1005 取（程序实际只会开一个）。
   */
  mouseModes(): MouseModes {
    const modes = this.modes();
    const on = (mode: TrackedMode) => (modes & (1 << TRACKED_MODES.indexOf(mode))) !== 0;
    return {
      tracking: on(1003)
        ? "any"
        : on(1002)
          ? "button"
          : on(1000)
            ? "normal"
            : on(9)
              ? "x10"
              : "none",
      format: on(1016)
        ? "sgrPixels"
        : on(1006)
          ? "sgr"
          : on(1015)
            ? "urxvt"
            : on(1005)
              ? "utf8"
              : "x10",
      cols: this.#cols,
      rows: this.#rows,
    };
  }

  /** 模式位（DEC 私有模式里 SAB 跟踪的那几个）。 */
  modes(): number {
    return this.#info(INFO.modes);
  }

  #mode(mode: TrackedMode): boolean {
    return (this.modes() & (1 << TRACKED_MODES.indexOf(mode))) !== 0;
  }

  setColors(colors: TerminalModelColors): void {
    this.#colors = colors;
    this.#full = true;
  }

  #rgb(word: number, fallback: number): number {
    const tag = (word >>> 24) & 3;
    if (tag === 2) return word & 0xffffff;
    if (tag !== 1) return fallback;
    const index = word & 0xff;
    if (index < 16) return this.#colors.palette?.[index] ?? XTERM_16[index] ?? 0;
    return extendedColor(index);
  }

  /** 一行打包格子 → 视图的格子（颜色按主题解析）。 */
  #cells(cells: Uint32Array, cols: number, extras: RowExtras) {
    const { graphemes } = extras;
    const foreground = this.#colors.foreground ?? 0xd4d4d4;
    const links = this.#rowLinks(extras.links);
    const line: TerminalCell[] = [];
    for (let x = 0; x < cols; x += 1) {
      const base = x * CELL_WORDS;
      const codepoint = cells[base] ?? 0;
      const style = cells[base + 3] ?? 0;
      const hyperlink = links?.[x] ?? 0;
      if (!codepoint && !style && !cells[base + 1] && !cells[base + 2] && !hyperlink) {
        line.push(BLANK_CELL);
        continue;
      }
      const fg = this.#rgb(cells[base + 1] ?? 0, foreground);
      const bg = this.#rgb(cells[base + 2] ?? 0, 0);
      const extra = (style & STYLE.grapheme) !== 0 ? graphemes.get(x) : undefined;
      line.push({
        codepoint,
        fg_r: (fg >> 16) & 0xff,
        fg_g: (fg >> 8) & 0xff,
        fg_b: fg & 0xff,
        bg_r: (bg >> 16) & 0xff,
        bg_g: (bg >> 8) & 0xff,
        bg_b: bg & 0xff,
        flags: style & 0xff,
        width: WIDTHS[(style >>> 8) & 3] ?? 1,
        hyperlink_id: hyperlink,
        grapheme_len: extra ? extra.length + 1 : 0,
      });
    }
    return line;
  }

  /** 这一行各列的链接编号（行附加区 kind 2 记录覆盖 x..xEnd）；没有链接时为 undefined。 */
  #rowLinks(links: readonly RowLink[]): number[] | undefined {
    if (!links.length) return undefined;
    const ids: number[] = [];
    for (const { x, xEnd, uri } of links) {
      let id = this.#linkIds.get(uri);
      if (id === undefined && this.#links.length >= MAX_LINKS) {
        // 终端输出不可信：链接目标太多时从头编号，不让表无限长（旧编号随下一次取行换新）。
        this.#links.length = 0;
        this.#linkIds.clear();
      }
      if (id === undefined) {
        this.#links.push(uri);
        id = this.#links.length;
        this.#linkIds.set(uri, id);
      }
      for (let col = x; col <= Math.min(xEnd, this.#cols - 1); col += 1) ids[col] = id;
    }
    return ids;
  }

  /** 格子 `hyperlink_id` 对应的 OSC 8 链接目标（视图按它打开链接；协议白名单由视图把关）。 */
  hyperlinkUri(id: number): string | undefined {
    return this.#links[id - 1];
  }

  getLine(y: number): TerminalCell[] | null {
    if (y < 0 || y >= this.#rows) return null;
    return this.#cells(this.#reader.rowCells(y), this.#cols, this.#reader.rowExtras(y));
  }

  /** 屏幕各行的文字（去行尾空白）。 */
  screenText(): string[] {
    this.#read();
    return this.#reader.lines();
  }

  getViewport(): TerminalCell[] {
    const cells: TerminalCell[] = [];
    for (let y = 0; y < this.#rows; y += 1) cells.push(...(this.getLine(y) ?? []));
    return cells;
  }

  getCursor(): { x: number; y: number; visible: boolean } {
    const flags = this.#info(INFO.cursorFlags);
    return {
      x: this.#info(INFO.cursorX),
      y: this.#info(INFO.cursorY),
      visible: (flags & CURSOR.visible) !== 0 && (flags & CURSOR.inViewport) !== 0,
    };
  }

  getDimensions(): { cols: number; rows: number } {
    return { cols: this.#cols, rows: this.#rows };
  }

  isRowDirty(y: number): boolean {
    return this.#full || this.#changed.has(y);
  }

  needsFullRedraw(): boolean {
    return this.#full;
  }

  clearDirty(): void {
    this.#full = false;
    this.#changed.clear();
  }

  getGraphemeString(row: number, col: number): string {
    const cells = this.#reader.rowCells(row);
    const first = cells[col * CELL_WORDS] ?? 0;
    if (!first) return "";
    const extra = this.#reader.rowExtras(row).graphemes.get(col) ?? [];
    return String.fromCodePoint(first, ...extra);
  }

  /** 历史行数（备用屏没有历史，为 0）。 */
  getScrollbackLength(): number {
    return this.#lastInfo[INFO.altScreen] ? 0 : this.#history.length;
  }

  /** 第 `offset` 行历史（0 最旧）；还没拉到的行先给空行，到了再整屏重画。 */
  getScrollbackLine(offset: number): TerminalCell[] | null {
    if (offset < 0 || offset >= this.getScrollbackLength()) return null;
    const line = this.#history.line(offset);
    if (!line) return Array.from({ length: this.#cols }, () => BLANK_CELL);
    const cells = this.#cells(line.cells, Math.min(line.cols, this.#cols), line.extras);
    while (cells.length < this.#cols) cells.push(BLANK_CELL);
    return cells;
  }

  getScrollbackGraphemeString(offset: number, col: number): string {
    const line = this.#history.line(offset);
    const first = line?.cells[col * CELL_WORDS] ?? 0;
    if (!line || !first) return "";
    return String.fromCodePoint(first, ...(line.extras.graphemes.get(col) ?? []));
  }

  isAlternateScreen(): boolean {
    return this.#info(INFO.altScreen) !== 0;
  }

  hasBracketedPaste(): boolean {
    return this.#mode(2004);
  }

  getMode(mode: number): boolean {
    return (TRACKED_MODES as readonly number[]).includes(mode) && this.#mode(mode as TrackedMode);
  }

  // 统一滚动视口（SIGO-195）要的历史行接口：本地历史行号只在末尾追加，视图行号即序号。
  sequenceOfRow(row: number): number {
    return row;
  }

  rowOfSequence(sequence: number): number {
    return sequence;
  }

  /** 第 `offset` 行历史的文字；还没拉到时为 undefined 并发起读取。 */
  scrollbackText(offset: number): string | undefined {
    if (offset < 0 || offset >= this.getScrollbackLength()) return undefined;
    return this.#history.text(offset);
  }

  findCachedHistoryRow(fragment: string): number | undefined {
    return this.isAlternateScreen() ? undefined : this.#history.findCached(fragment);
  }
}
