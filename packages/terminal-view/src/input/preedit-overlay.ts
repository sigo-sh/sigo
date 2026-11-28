import type { Preedit } from "./backend.ts";
import { graphemeCells } from "./cell-width.ts";

// 预编辑覆盖层：把输入法的预编辑串画在光标处，盖在后面的格子上，不推开已有内容。
// 每个字素按格子绝对定位（宽字符 2 格），超出行尾折到下一行行首；容器裁到终端画面范围，
// 不产生横向滚动，也不撑大页面。

/** ghostty-web CanvasRenderer 的默认前景、背景，主题没给时与画面一致。 */
const DEFAULT_FOREGROUND = "#d4d4d4";
const DEFAULT_BACKGROUND = "#1e1e1e";

export interface PreeditLayout {
  /** 光标所在列、行（视口内，0 起）。 */
  readonly col: number;
  readonly row: number;
  readonly cols: number;
  readonly rows: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly foreground: string | undefined;
  readonly background: string | undefined;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });

export class PreeditOverlay {
  readonly #container: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.#container = document.createElement("div");
    this.#container.setAttribute("aria-hidden", "true");
    Object.assign(this.#container.style, {
      position: "absolute",
      left: "0px",
      top: "0px",
      width: "0px",
      height: "0px",
      overflow: "hidden",
      pointerEvents: "none",
      display: "none",
    } satisfies Partial<CSSStyleDeclaration>);
    parent.append(this.#container);
  }

  show(preedit: Preedit, layout: PreeditLayout): void {
    const container = this.#container;
    if (!preedit.text) {
      this.hide();
      return;
    }
    const foreground = layout.foreground ?? DEFAULT_FOREGROUND;
    const background = layout.background ?? DEFAULT_BACKGROUND;
    Object.assign(container.style, {
      display: "block",
      width: `${layout.cols * layout.cellWidth}px`,
      height: `${layout.rows * layout.cellHeight}px`,
    } satisfies Partial<CSSStyleDeclaration>);

    const cells: HTMLSpanElement[] = [];
    let col = layout.col;
    let row = layout.row;
    for (const { segment, index } of segmenter.segment(preedit.text)) {
      const width = graphemeCells(segment);
      if (col + width > layout.cols) {
        col = 0;
        row += 1;
      }
      // 输入法选中的分节反色显示，其余为终端前景色加下划线。
      const selected =
        preedit.selectionStart < preedit.selectionEnd &&
        index >= preedit.selectionStart &&
        index < preedit.selectionEnd;
      const cell = document.createElement("span");
      cell.textContent = segment;
      Object.assign(cell.style, {
        position: "absolute",
        left: `${col * layout.cellWidth}px`,
        top: `${row * layout.cellHeight}px`,
        width: `${width * layout.cellWidth}px`,
        height: `${layout.cellHeight}px`,
        lineHeight: `${layout.cellHeight}px`,
        fontFamily: layout.fontFamily,
        fontSize: `${layout.fontSize}px`,
        textAlign: "center",
        whiteSpace: "pre",
        overflow: "hidden",
        color: selected ? background : foreground,
        background: selected ? foreground : background,
        // 下划线画满整格（宽字符两格），与终端的下划线一致。
        boxShadow: `inset 0 -2px 0 ${selected ? background : foreground}`,
      } satisfies Partial<CSSStyleDeclaration>);
      cells.push(cell);
      col += width;
    }
    container.replaceChildren(...cells);
  }

  hide(): void {
    this.#container.style.display = "none";
    this.#container.replaceChildren();
  }

  dispose(): void {
    this.#container.remove();
  }
}
