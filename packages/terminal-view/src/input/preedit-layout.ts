import type { Preedit } from "./backend.ts";
import { graphemeCells } from "./cell-width.ts";

// 预编辑串的格子布局：从光标格起逐字素排（宽字符 2 格），超出行尾折到下一行行首。
// DOM 覆盖层（现有渲染器）与外部渲染器的图层（SIGO-185）共用这一套规则。

export interface PreeditCellLayout {
  readonly text: string;
  readonly col: number;
  readonly row: number;
  readonly width: 1 | 2;
  /** 输入法选中的分节（反色显示）。 */
  readonly selected: boolean;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export function layoutPreedit(
  preedit: Preedit,
  origin: { readonly col: number; readonly row: number; readonly cols: number },
): PreeditCellLayout[] {
  const cells: PreeditCellLayout[] = [];
  let col = origin.col;
  let row = origin.row;
  for (const { segment, index } of segmenter.segment(preedit.text)) {
    const width = graphemeCells(segment);
    if (col + width > origin.cols) {
      col = 0;
      row += 1;
    }
    const selected =
      preedit.selectionStart < preedit.selectionEnd &&
      index >= preedit.selectionStart &&
      index < preedit.selectionEnd;
    cells.push({ text: segment, col, row, width, selected });
    col += width;
  }
  return cells;
}
