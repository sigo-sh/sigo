// 主线程读屏幕 SAB 的终端状态（ADR-0028，SIGO-285）：给终端视图的输入层、指针层与读屏层用。
// 画面不走这里（渲染 worker 自己读同一块 SAB）；这里只在主线程按需读模式位、光标和可见行文字。
// 回看历史不在 SAB 里（SIGO-283：历史按请求从解析 worker 取），本路径暂不提供，历史长度恒为 0。
import type { ExternalTerminalModel, TerminalCell, TerminalModelColors } from "@sigo/terminal-view";
import {
  CELL_WORDS,
  CURSOR,
  INFO,
  STYLE,
  TRACKED_MODES,
  type TrackedMode,
} from "@sigo/terminal-vt/layout";
import { ScreenReader } from "@sigo/terminal-vt/screen";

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

  constructor(buffer: SharedArrayBuffer) {
    this.#reader = new ScreenReader(buffer);
    this.sync();
  }

  /** 屏幕换了一块 SAB（超出容量、解析 worker 重建）：从整屏读起。 */
  replace(buffer: SharedArrayBuffer): void {
    this.#reader = new ScreenReader(buffer);
    this.#full = true;
    this.sync();
  }

  /** 读一次 SAB：有变化（新行、尺寸、光标）时返回 true。写者正在写时返回 false，下一帧再读。 */
  sync(): boolean {
    const snapshot = this.#reader.read();
    if (!snapshot) return false;
    this.#lastInfo = snapshot.info;
    const resized = snapshot.cols !== this.#cols || snapshot.rows !== this.#rows;
    this.#cols = Math.max(1, snapshot.cols);
    this.#rows = Math.max(1, snapshot.rows);
    if (resized) this.#full = true;
    for (const y of snapshot.changedRows) this.#changed.add(y);
    return resized || snapshot.changedRows.length > 0;
  }

  get cols(): number {
    return this.#cols;
  }

  /** 先读一次 SAB（变了的行记进脏行，不丢），再取 info 槽位：按键编码要此刻的模式。 */
  #info(slot: number): number {
    this.sync();
    return this.#lastInfo[slot] ?? 0;
  }

  get kittyKeyboardFlags(): number {
    return this.#info(INFO.kitty);
  }

  readonly screenModesPending = false;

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

  getLine(y: number): TerminalCell[] | null {
    if (y < 0 || y >= this.#rows) return null;
    const cells = this.#reader.rowCells(y);
    const extras = this.#reader.rowExtras(y);
    const foreground = this.#colors.foreground ?? 0xd4d4d4;
    const line: TerminalCell[] = [];
    for (let x = 0; x < this.#cols; x += 1) {
      const base = x * CELL_WORDS;
      const codepoint = cells[base] ?? 0;
      const style = cells[base + 3] ?? 0;
      if (!codepoint && !style && !cells[base + 1] && !cells[base + 2]) {
        line.push(BLANK_CELL);
        continue;
      }
      const fg = this.#rgb(cells[base + 1] ?? 0, foreground);
      const bg = this.#rgb(cells[base + 2] ?? 0, 0);
      const extra = (style & STYLE.grapheme) !== 0 ? extras.graphemes.get(x) : undefined;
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
        hyperlink_id: 0,
        grapheme_len: extra ? extra.length + 1 : 0,
      });
    }
    return line;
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

  getScrollbackLength(): number {
    return 0;
  }

  getScrollbackLine(): TerminalCell[] | null {
    return null;
  }

  getScrollbackGraphemeString(): string {
    return "";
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

  // 统一滚动视口（SIGO-195）要的历史行接口：本路径没有回看历史，屏幕行号即序号。
  sequenceOfRow(row: number): number {
    return row;
  }

  rowOfSequence(sequence: number): number {
    return sequence;
  }

  scrollbackText(): string | undefined {
    return undefined;
  }

  findCachedHistoryRow(): number | undefined {
    return undefined;
  }
}
