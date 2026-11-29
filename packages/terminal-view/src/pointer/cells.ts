// 指针层共用的格子读取：行号一律是「绝对行」（回看历史 0..len-1 之后接屏幕行），
// 不随视口滚动变化；视口行 = 绝对行 - 回看行数 + 视口离底部的行数。
import type { GhosttyCell } from "ghostty-web";

import type { TerminalModel } from "../model.ts";

export interface CellPoint {
  /** 绝对行。 */
  readonly row: number;
  readonly col: number;
}

export function comparePoints(a: CellPoint, b: CellPoint): number {
  return a.row - b.row || a.col - b.col;
}

export function lineAt(terminal: TerminalModel, row: number): GhosttyCell[] | null {
  const scrollback = terminal.getScrollbackLength();
  return row < scrollback ? terminal.getScrollbackLine(row) : terminal.getLine(row - scrollback);
}

/** 一格的显示文字；宽字符的占位格（width 0）返回空串，空格子返回空格。 */
export function cellText(
  terminal: TerminalModel,
  row: number,
  col: number,
  cell: GhosttyCell,
): string {
  if (cell.width === 0) return "";
  if (cell.codepoint === 0) return " ";
  if (cell.grapheme_len > 0) {
    const scrollback = terminal.getScrollbackLength();
    return row < scrollback
      ? terminal.getScrollbackGraphemeString(row, col)
      : terminal.getGraphemeString(row - scrollback, col);
  }
  return String.fromCodePoint(cell.codepoint);
}

/** [start, end] 闭区间内的文字：每行去掉行尾空白，行间用 \n。 */
export function readText(terminal: TerminalModel, start: CellPoint, end: CellPoint): string {
  const lines: string[] = [];
  for (let row = start.row; row <= end.row; row++) {
    const cells = lineAt(terminal, row) ?? [];
    const from = row === start.row ? start.col : 0;
    const to = row === end.row ? Math.min(end.col, cells.length - 1) : cells.length - 1;
    let text = "";
    for (let col = from; col <= to; col++) {
      const cell = cells[col];
      text += cell ? cellText(terminal, row, col, cell) : " ";
    }
    lines.push(text.trimEnd());
  }
  return lines.join("\n");
}
