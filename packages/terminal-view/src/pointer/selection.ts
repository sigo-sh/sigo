// 选区模型（SIGO-152）。没有复用 ghostty-web 的 SelectionManager，理由见 controller.ts 顶部。
// 这里只存两端的绝对位置；渲染器通过 `renderTarget` 读视口坐标，形状与 SelectionManager 被渲染器调用的四个方法一致。

import type { TerminalModel } from "../model.ts";
import { cellText, comparePoints, lineAt, readText } from "./cells.ts";
import type { CellPoint } from "./cells.ts";

export interface SelectionViewport {
  terminal(): TerminalModel;
  /** 视口离底部回看的行数。 */
  offset(): number;
  rows(): number;
  cols(): number;
}

/** 渲染器读取选区用的视口坐标（闭区间）；`rectangle` 时两端是左上与右下两角（SIGO-192）。 */
export interface ViewportSelection {
  startCol: number;
  startRow: number;
  endCol: number;
  endRow: number;
  rectangle: boolean;
}

/** CanvasRenderer 实际调用的选区接口。 */
export interface SelectionRenderTarget {
  hasSelection(): boolean;
  getSelectionCoords(): ViewportSelection | null;
  getDirtySelectionRows(): Set<number>;
  clearDirtySelectionRows(): void;
}

const WORD = /[\p{L}\p{N}_-]/u;

export class Selection {
  readonly #viewport: SelectionViewport;
  readonly #dirtyRows = new Set<number>();
  #anchor: CellPoint | null = null;
  #head: CellPoint | null = null;
  /** 矩形选区（SIGO-192，Host 的手势给出）。 */
  #rectangle = false;
  /** Host 按 Ghostty 的写法给的复制文字（软换行接回）；选区一变就作废，退回按镜像读。 */
  #hostText: string | undefined;

  readonly renderTarget: SelectionRenderTarget = {
    hasSelection: () => this.hasSelection(),
    getSelectionCoords: () => this.#viewportRange(),
    getDirtySelectionRows: () => this.#dirtyRows,
    clearDirtySelectionRows: () => this.#dirtyRows.clear(),
  };

  constructor(viewport: SelectionViewport) {
    this.#viewport = viewport;
  }

  hasSelection(): boolean {
    return this.#anchor !== null && this.#head !== null;
  }

  text(): string {
    if (this.#hostText !== undefined && this.hasSelection()) return this.#hostText;
    const range = this.#range();
    if (!range) return "";
    const terminal = this.#viewport.terminal();
    if (!this.#rectangle) return readText(terminal, range.start, range.end);
    const left = Math.min(range.start.col, range.end.col);
    const right = Math.max(range.start.col, range.end.col);
    const lines: string[] = [];
    for (let row = range.start.row; row <= range.end.row; row++)
      lines.push(readText(terminal, { row, col: left }, { row, col: right }));
    return lines.join("\n");
  }

  /** 记下 Host 给的复制文字（与当前选区对应，SIGO-192）。 */
  setHostText(text: string): void {
    this.#hostText = text;
  }

  /** 视口行列转绝对位置。 */
  toAbsolute(viewportRow: number, col: number): CellPoint {
    const scrollback = this.#viewport.terminal().getScrollbackLength();
    return { row: scrollback + viewportRow - this.#viewport.offset(), col };
  }

  set(anchor: CellPoint, head: CellPoint, rectangle = false): void {
    this.#markDirty();
    this.#anchor = anchor;
    this.#head = head;
    this.#rectangle = rectangle;
    this.#hostText = undefined;
    this.#markDirty();
  }

  extendTo(head: CellPoint): void {
    if (!this.#anchor) return;
    this.set(this.#anchor, head, this.#rectangle);
  }

  selectWord(at: CellPoint): void {
    const terminal = this.#viewport.terminal();
    const cells = lineAt(terminal, at.row);
    if (!cells) return;
    const isWord = (col: number): boolean => {
      const cell = cells[col];
      if (!cell) return false;
      // 宽字符的占位格算作前一个字的一部分。
      if (cell.width === 0) return col > 0 && isWord(col - 1);
      return WORD.test(cellText(terminal, at.row, col, cell));
    };
    if (!isWord(at.col)) {
      this.set(at, at);
      return;
    }
    let start = at.col;
    while (start > 0 && isWord(start - 1)) start--;
    let end = at.col;
    while (end < cells.length - 1 && isWord(end + 1)) end++;
    this.set({ row: at.row, col: start }, { row: at.row, col: end });
  }

  selectLine(row: number): void {
    this.set({ row, col: 0 }, { row, col: this.#viewport.cols() - 1 });
  }

  clear(): void {
    if (!this.hasSelection()) return;
    this.#markDirty();
    this.#anchor = null;
    this.#head = null;
    this.#rectangle = false;
    this.#hostText = undefined;
  }

  #range(): { start: CellPoint; end: CellPoint } | null {
    if (!this.#anchor || !this.#head) return null;
    return comparePoints(this.#anchor, this.#head) <= 0
      ? { start: this.#anchor, end: this.#head }
      : { start: this.#head, end: this.#anchor };
  }

  #viewportRange(): ViewportSelection | null {
    const range = this.#range();
    if (!range) return null;
    const shift = this.#viewport.offset() - this.#viewport.terminal().getScrollbackLength();
    const last = this.#viewport.rows() - 1;
    let startRow = range.start.row + shift;
    let endRow = range.end.row + shift;
    let startCol = range.start.col;
    let endCol = range.end.col;
    if (endRow < 0 || startRow > last) return null;
    const rectangle = this.#rectangle;
    // 矩形选区越出视口时只裁行，列不变。
    if (startRow < 0) {
      startRow = 0;
      if (!rectangle) startCol = 0;
    }
    if (endRow > last) {
      endRow = last;
      if (!rectangle) endCol = this.#viewport.cols() - 1;
    }
    return { startCol, startRow, endCol, endRow, rectangle };
  }

  #markDirty() {
    const range = this.#viewportRange();
    if (!range) return;
    for (let row = range.startRow; row <= range.endRow; row++) this.#dirtyRows.add(row);
  }
}
