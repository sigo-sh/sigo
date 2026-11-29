// 外部渲染器的交互图层（SIGO-185）：把视图持有的选区、悬停链接、滚动条、预编辑与回看位置整理成
// `ExternalRendererOverlay`。编码见 model.ts 的说明；Rust 侧解码在
// packages/terminal-renderer/crates/renderer/src/overlay.rs，两边改一边要同步另一边。
import type { Preedit } from "./input/backend.ts";
import { layoutPreedit } from "./input/preedit-layout.ts";
import type {
  ExternalRendererOverlay,
  TerminalCell,
  TerminalModel,
  TerminalPrediction,
} from "./model.ts";
import type { ViewportLink } from "./pointer/link-hover.ts";
import { scrollbarGeometry } from "./pointer/scrollbar.ts";
import type { ViewportSelection } from "./pointer/selection.ts";

export interface OverlayInput {
  readonly terminal: TerminalModel;
  readonly cols: number;
  readonly rows: number;
  readonly offset: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly selection: ViewportSelection | null;
  readonly link: ViewportLink | null;
  /** 滚动条这一帧的不透明度（0 不画）。 */
  readonly scrollbarOpacity: number;
  /** 组合中的预编辑串与光标格；不在组合中为 null。 */
  readonly preedit: { readonly value: Preedit; readonly col: number; readonly row: number } | null;
  /** 本地预测回显（SIGO-191）；回看中不画。 */
  readonly prediction?: TerminalPrediction | null;
  /** 亚行滚动（SIGO-192）：在 `offset` 之上再往上滚的行数（0 ≤ fraction < 1）。 */
  readonly fraction?: number;
  /** 视口里的搜索匹配（SIGO-192，已换成视口坐标）。 */
  readonly matches?: { readonly spans: Uint32Array; readonly active: number } | null;
}

function rgb(r: number, g: number, b: number): number {
  return ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff);
}

/** 一格历史的文字：宽字符尾格与空白格没有文字。 */
function historyText(terminal: TerminalModel, line: number, col: number, cell: TerminalCell) {
  if (cell.width === 0 || cell.codepoint === 0) return "";
  if (cell.grapheme_len > 0) return terminal.getScrollbackGraphemeString(line, col);
  return String.fromCodePoint(cell.codepoint);
}

function codePoints(text: string): number {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

/** 停在两行之间（亚行滚动）：多推视口之上那一行。 */
function between(input: OverlayInput): boolean {
  return (input.fraction ?? 0) > 0;
}

/**
 * 视口顶部 `rows` 行历史（与 CanvasRenderer 相同：第 t 行是历史第 `长度 - offset + t` 行）。亚行滚动时（SIGO-192）
 * 顶上多一行：视口第 0 行之上那一行。
 */
function packHistory(input: OverlayInput): ExternalRendererOverlay["history"] {
  const above = between(input) ? 1 : 0;
  const rows = Math.min(input.offset, input.rows) + above;
  if (rows <= 0) return null;
  const { terminal, cols } = input;
  const cells = new Uint32Array(rows * cols * 3);
  let text = "";
  const first = terminal.getScrollbackLength() - input.offset - above;
  for (let row = 0; row < rows; row++) {
    const line = first + row;
    const source = line >= 0 ? terminal.getScrollbackLine(line) : null;
    for (let col = 0; col < cols; col++) {
      const index = (row * cols + col) * 3;
      const cell = source?.[col];
      if (!cell) {
        // 缺的行（镜像还在拉取）与列数对不上的尾巴画空白格。
        cells[index + 2] = 1 << 8;
        continue;
      }
      const glyph = historyText(terminal, line, col, cell);
      text += glyph;
      cells[index] = rgb(cell.fg_r, cell.fg_g, cell.fg_b);
      cells[index + 1] = rgb(cell.bg_r, cell.bg_g, cell.bg_b);
      cells[index + 2] = (cell.flags & 0xff) | (cell.width << 8) | (codePoints(glyph) << 16);
    }
  }
  return { rows, cells, text };
}

function packPreedit(input: OverlayInput): ExternalRendererOverlay["preedit"] {
  const { preedit } = input;
  if (!preedit?.value.text) return null;
  const layout = layoutPreedit(preedit.value, {
    col: preedit.col,
    row: preedit.row,
    cols: input.cols,
  });
  const cells = new Uint32Array(layout.length * 3);
  let text = "";
  layout.forEach((cell, index) => {
    cells[index * 3] = cell.col;
    cells[index * 3 + 1] = cell.row;
    cells[index * 3 + 2] =
      cell.width | (Number(cell.selected) << 8) | (codePoints(cell.text) << 16);
    text += cell.text;
  });
  return { cells, text };
}

/** 预测字按格编码 `[列, 行, 宽度 | 字数 << 16]`（宿主只预测窄字符，宽度恒为 1）。 */
function packPrediction(
  input: OverlayInput,
): NonNullable<ExternalRendererOverlay["prediction"]> | null {
  const { prediction } = input;
  if (!prediction?.cells.length || input.offset > 0) return null;
  const cells = new Uint32Array(prediction.cells.length * 3);
  let text = "";
  prediction.cells.forEach((cell, index) => {
    cells[index * 3] = cell.col;
    cells[index * 3 + 1] = cell.row;
    cells[index * 3 + 2] = 1 | (codePoints(cell.text) << 16);
    text += cell.text;
  });
  return { cells, text, cursor: prediction.cursor && { ...prediction.cursor } };
}

function scrollbar(input: OverlayInput): ExternalRendererOverlay["scrollbar"] {
  if (input.scrollbarOpacity <= 0) return null;
  const geometry = scrollbarGeometry(
    input.cols * input.cellWidth,
    input.rows * input.cellHeight,
    input.rows,
    input.terminal.getScrollbackLength(),
    input.offset,
  );
  return {
    left: geometry.barLeft,
    trackTop: geometry.trackTop,
    trackHeight: geometry.trackHeight,
    thumbTop: geometry.thumbTop,
    thumbHeight: geometry.thumbHeight,
    opacity: input.scrollbarOpacity,
    scrolled: input.offset > 0,
  };
}

export function buildOverlay(input: OverlayInput): ExternalRendererOverlay {
  return {
    history: packHistory(input),
    selection: input.selection && { ...input.selection },
    // 悬停记录在滚动之后才清掉：越出视口的那一下不画。
    link:
      input.link && input.link.row >= 0 && input.link.row < input.rows ? { ...input.link } : null,
    scrollbar: scrollbar(input),
    preedit: packPreedit(input),
    prediction: packPrediction(input),
    scroll: between(input) ? (input.fraction ?? 0) * input.cellHeight : 0,
    matches: input.matches ?? null,
  };
}

function sameWords(a: Uint32Array, b: Uint32Array): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index++) if (a[index] !== b[index]) return false;
  return true;
}

function samePacked(
  a: { readonly cells: Uint32Array; readonly text: string } | null,
  b: { readonly cells: Uint32Array; readonly text: string } | null,
): boolean {
  if (!a || !b) return a === b;
  return a.text === b.text && sameWords(a.cells, b.cells);
}

function sameFields<T extends object>(a: T | null, b: T | null): boolean {
  if (!a || !b) return a === b;
  return (Object.keys(a) as (keyof T)[]).every((key) => a[key] === b[key]);
}

/** 两份图层画出来是否一样（没变就不发，免得每个差分帧多一条消息）。 */
export function sameOverlay(a: ExternalRendererOverlay, b: ExternalRendererOverlay): boolean {
  return (
    a.history?.rows === b.history?.rows &&
    samePacked(a.history, b.history) &&
    samePacked(a.preedit, b.preedit) &&
    samePacked(a.prediction ?? null, b.prediction ?? null) &&
    sameFields(a.prediction?.cursor ?? null, b.prediction?.cursor ?? null) &&
    sameFields(a.selection, b.selection) &&
    sameFields(a.link, b.link) &&
    sameFields(a.scrollbar, b.scrollbar) &&
    (a.scroll ?? 0) === (b.scroll ?? 0) &&
    sameMatches(a.matches ?? null, b.matches ?? null)
  );
}

function sameMatches(
  a: { readonly spans: Uint32Array; readonly active: number } | null,
  b: { readonly spans: Uint32Array; readonly active: number } | null,
): boolean {
  if (!a || !b) return a === b;
  return a.active === b.active && sameWords(a.spans, b.spans);
}
