// 测试用的终端状态（`@sigo/terminal-view/testing`）：读 @sigo/terminal-vt 屏幕 SAB 的 ExternalTerminalModel，
// 形状同工作台本地呈现路径的屏幕模型（ADR-0028），历史行同步向同一线程里的 VtTerminal 要（测试里没有解析 worker）。
// 视图与渲染器两个包的浏览器测试共用；只给测试用，不进产品路径。
import type { KeyModes } from "@sigo/terminal-vt/input";
import {
  CELL_WORDS,
  CURSOR,
  INFO,
  KEY_FLAGS,
  STYLE,
  TRACKED_MODES,
  decodeExtras,
  type RowExtras,
  type RowLink,
  type TrackedMode,
} from "@sigo/terminal-vt/layout";
import { ScreenReader } from "@sigo/terminal-vt/screen";
import type { VtHistory } from "@sigo/terminal-vt/vt";

import type { ExternalTerminalModel, TerminalCell, TerminalModelColors } from "../model.ts";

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

/** 同步读历史：第 `start` 行起 `count` 行（0 最旧）。 */
export type ReadHistory = (start: number, count: number) => VtHistory;

export class VtScreenModel implements ExternalTerminalModel {
  #reader: ScreenReader;
  readonly #history: ReadHistory;
  #colors: TerminalModelColors = {};
  readonly #changed = new Set<number>();
  #full = true;
  #cols = 1;
  #rows = 1;
  #info: Uint32Array = new Uint32Array(32);
  readonly #linkIds = new Map<string, number>();
  readonly #links: string[] = [];
  /** 模拟订阅恢复：活动屏模式等新快照（测试用，见 {@link invalidateScreenModes}）。 */
  #modesPending = false;

  constructor(buffer: SharedArrayBuffer, history: ReadHistory) {
    this.#reader = new ScreenReader(buffer);
    this.#history = history;
    this.#read();
  }

  /** 屏幕换了一块 SAB（超出容量）：从整屏读起。 */
  replace(buffer: SharedArrayBuffer): void {
    this.#reader = new ScreenReader(buffer);
    this.#full = true;
    this.#read();
  }

  /** 读一次 SAB；写者正在写时什么都不做（测试里写读同一线程，不会发生）。 */
  #read(): void {
    const snapshot = this.#reader.read();
    if (!snapshot) return;
    this.#info = snapshot.info;
    if (snapshot.cols !== this.#cols || snapshot.rows !== this.#rows) this.#full = true;
    this.#cols = Math.max(1, snapshot.cols);
    this.#rows = Math.max(1, snapshot.rows);
    for (const y of snapshot.changedRows) this.#changed.add(y);
  }

  /** 写者发布了新帧后调用：读进来。 */
  sync(): void {
    this.#read();
  }

  /** 模式位作废，直到 {@link resolveScreenModes}（视图据此扣住依赖模式的输入与滚轮）。 */
  invalidateScreenModes(): void {
    this.#modesPending = true;
  }

  resolveScreenModes(): void {
    this.#modesPending = false;
  }

  get screenModesPending(): boolean {
    return this.#modesPending;
  }

  get cols(): number {
    return this.#cols;
  }

  get kittyKeyboardFlags(): number | undefined {
    return this.#modesPending ? undefined : (this.#info[INFO.kitty] ?? 0);
  }

  #modes(): number {
    return this.#modesPending ? 0 : (this.#info[INFO.modes] ?? 0);
  }

  #mode(mode: TrackedMode): boolean {
    return (this.#modes() & (1 << TRACKED_MODES.indexOf(mode))) !== 0;
  }

  /** 按键编码要的终端状态（同工作台屏幕模型的 keyModes）。 */
  keyModes(): KeyModes {
    return {
      cursorKeys: this.#mode(1),
      keypad: this.#mode(66),
      kittyFlags: this.kittyKeyboardFlags ?? 0,
      modifyOtherKeys2: ((this.#info[INFO.keyFlags] ?? 0) & KEY_FLAGS.modifyOtherKeys2) !== 0,
      altEscPrefix: this.#mode(1036),
      backarrow: this.#mode(67),
      ignoreKeypadWithNumlock: this.#mode(1035),
    };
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

  #cells(cells: Uint32Array, cols: number, extras: RowExtras, offset = 0): TerminalCell[] {
    const foreground = this.#colors.foreground ?? 0xd4d4d4;
    const links = this.#rowLinks(extras.links);
    const line: TerminalCell[] = [];
    for (let x = 0; x < cols; x += 1) {
      const base = offset + x * CELL_WORDS;
      const codepoint = cells[base] ?? 0;
      const style = cells[base + 3] ?? 0;
      const hyperlink = links?.[x] ?? 0;
      if (!codepoint && !style && !cells[base + 1] && !cells[base + 2] && !hyperlink) {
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
        hyperlink_id: hyperlink,
        grapheme_len: extra ? extra.length + 1 : 0,
      });
    }
    return line;
  }

  #rowLinks(links: readonly RowLink[]): number[] | undefined {
    if (!links.length) return undefined;
    const ids: number[] = [];
    for (const { x, xEnd, uri } of links) {
      let id = this.#linkIds.get(uri);
      if (id === undefined) {
        this.#links.push(uri);
        id = this.#links.length;
        this.#linkIds.set(uri, id);
      }
      for (let col = x; col <= Math.min(xEnd, this.#cols - 1); col += 1) ids[col] = id;
    }
    return ids;
  }

  hyperlinkUri(id: number): string | undefined {
    return this.#links[id - 1];
  }

  getLine(y: number): TerminalCell[] | null {
    if (y < 0 || y >= this.#rows) return null;
    return this.#cells(this.#reader.rowCells(y), this.#cols, this.#reader.rowExtras(y));
  }

  getViewport(): TerminalCell[] {
    const cells: TerminalCell[] = [];
    for (let y = 0; y < this.#rows; y += 1) cells.push(...(this.getLine(y) ?? []));
    return cells;
  }

  getCursor(): { x: number; y: number; visible: boolean } {
    const flags = this.#info[INFO.cursorFlags] ?? 0;
    return {
      x: this.#info[INFO.cursorX] ?? 0,
      y: this.#info[INFO.cursorY] ?? 0,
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
    const first = this.#reader.rowCells(row)[col * CELL_WORDS] ?? 0;
    if (!first) return "";
    return String.fromCodePoint(first, ...(this.#reader.rowExtras(row).graphemes.get(col) ?? []));
  }

  /** 历史行数（备用屏没有历史，为 0）。 */
  getScrollbackLength(): number {
    return (this.#info[INFO.altScreen] ?? 0) !== 0 ? 0 : (this.#info[INFO.scrollback] ?? 0);
  }

  #historyLine(offset: number): { line: VtHistory; extras: RowExtras } | undefined {
    if (offset < 0 || offset >= this.getScrollbackLength()) return undefined;
    const line = this.#history(offset, 1);
    if (line.rows < 1) return undefined;
    return { line, extras: decodeExtras(line.extras, 0) };
  }

  getScrollbackLine(offset: number): TerminalCell[] | null {
    const found = this.#historyLine(offset);
    if (!found) return null;
    const cells = this.#cells(
      found.line.cells,
      Math.min(found.line.cols, this.#cols),
      found.extras,
    );
    while (cells.length < this.#cols) cells.push(BLANK_CELL);
    return cells;
  }

  getScrollbackGraphemeString(offset: number, col: number): string {
    const found = this.#historyLine(offset);
    const first = found?.line.cells[col * CELL_WORDS] ?? 0;
    if (!found || !first) return "";
    return String.fromCodePoint(first, ...(found.extras.graphemes.get(col) ?? []));
  }

  isAlternateScreen(): boolean {
    return !this.#modesPending && (this.#info[INFO.altScreen] ?? 0) !== 0;
  }

  hasBracketedPaste(): boolean {
    return this.#mode(2004);
  }

  getMode(mode: number): boolean {
    return (TRACKED_MODES as readonly number[]).includes(mode) && this.#mode(mode as TrackedMode);
  }
}
