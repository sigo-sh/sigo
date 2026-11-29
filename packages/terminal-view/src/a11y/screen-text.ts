// 读屏层的文字来源（SIGO-188）：按行读视口与屏幕的纯文字，并比较两次屏幕算出「新输出」。
// 行号口径同指针层（pointer/cells.ts）：绝对行 = 回看历史 0..len-1 之后接屏幕行。
import type { TerminalModel } from "../model.ts";
import { readText } from "../pointer/cells.ts";

function lineText(terminal: TerminalModel, row: number, cols: number): string {
  if (row < 0) return "";
  return readText(terminal, { row, col: 0 }, { row, col: cols - 1 });
}

/**
 * 视口里看得见的 `rows` 行文字：贴底时是屏幕行；回看时顶部是历史行、屏幕行随之下移
 * （与 CanvasRenderer、外部渲染器图层同一口径：视口第 y 行 = 绝对行 `历史长度 - offset + y`）。
 */
export function viewportLines(
  terminal: TerminalModel,
  cols: number,
  rows: number,
  offset: number,
): string[] {
  const first = terminal.getScrollbackLength() - offset;
  return Array.from({ length: rows }, (_, y) => lineText(terminal, first + y, cols));
}

/** 屏幕上的 `rows` 行文字（不随回看变化，用来判断新输出）。 */
export function screenLines(terminal: TerminalModel, cols: number, rows: number): string[] {
  const first = terminal.getScrollbackLength();
  return Array.from({ length: rows }, (_, y) => lineText(terminal, first + y, cols));
}

export interface NewOutput {
  /** 新出现的文字片段，按屏幕自上而下；同一行续写时只含续上的部分。 */
  readonly chunks: readonly string[];
  /** 估计的新增行数：片段数加上两次比较之间滚出屏幕、已经读不到的行数。 */
  readonly lines: number;
}

/**
 * 屏幕上移了几行：历史长度增长了就按增长量（夹到屏幕高度）；历史没长（全屏程序、历史已满）时找最小的
 * 上移量 s，使旧屏第 s 行起与新屏逐行一致（最后一行重叠行可能被续写，不要求相等），且至少有一行非空。
 */
function shiftOf(previous: readonly string[], next: readonly string[], scrolled: number): number {
  const rows = Math.min(previous.length, next.length);
  if (scrolled > 0) return Math.min(scrolled, rows);
  for (let shift = 1; shift < rows; shift++) {
    let matched = true;
    let content = false;
    for (let y = 0; y < rows - shift - 1; y++) {
      if (previous[y + shift] !== next[y]) {
        matched = false;
        break;
      }
      if (next[y]) content = true;
    }
    if (matched && content) return shift;
  }
  return 0;
}

/**
 * 两次屏幕之间的新输出。`scrolled` 是这段时间历史长度的增量。逐行对比上移后的旧屏与新屏：
 * 内容不变跳过；旧行是新行的前缀（续写、回显）只取续上的部分；新行是旧行的前缀（退格删除）跳过；
 * 其余整行算新输出。空串不算。
 */
export function newOutput(
  previous: readonly string[],
  next: readonly string[],
  scrolled: number,
): NewOutput {
  const shift = shiftOf(previous, next, scrolled);
  const chunks: string[] = [];
  for (const [y, line] of next.entries()) {
    const old = previous[y + shift] ?? "";
    if (line === old || !line) continue;
    if (line.startsWith(old)) chunks.push(line.slice(old.length));
    else if (!old.startsWith(line)) chunks.push(line);
  }
  // 上移的 shift 行原本就在旧屏上；历史里多出来的其余行是两次比较之间滚过去、已经读不到的新输出。
  const lost = Math.max(0, scrolled - shift);
  return { chunks, lines: chunks.length + lost };
}
