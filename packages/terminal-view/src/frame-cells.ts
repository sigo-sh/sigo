import type { GhosttyCell, IRenderable } from "ghostty-web";

import type { TerminalModel } from "./model.ts";

/**
 * 给 CanvasRenderer 的一帧渲染视图：整帧只从 wasm 取一次视口，再按行切片。
 *
 * ghostty-web 0.4.0 的 `TerminalModel.getLine(y)` 每次都把整屏视口拷出来并解析全部格子，
 * 渲染器每画一行调一次，一帧的工作量随行数平方增长（见 docs/research/terminal-view-performance.md）。
 * 一帧之内终端状态不变（渲染期间不写入），所以视口取一次即可；每行仍返回副本，
 * 和原 `getLine` 一样不让渲染器拿到会被复用的格子池。只在一次 `render` 调用内使用，用完即弃。
 */
export function frameCells(terminal: TerminalModel): IRenderable {
  let viewport: GhosttyCell[] | undefined;
  return {
    getLine(y) {
      const { cols, rows } = terminal.getDimensions();
      if (y < 0 || y >= rows) return null;
      if (!viewport) {
        terminal.update();
        viewport = terminal.getViewport();
      }
      const start = y * cols;
      return viewport.slice(start, start + cols).map((cell) => Object.assign({}, cell));
    },
    getCursor: () => terminal.getCursor(),
    getDimensions: () => terminal.getDimensions(),
    isRowDirty: (y) => terminal.isRowDirty(y),
    needsFullRedraw: () => terminal.needsFullRedraw(),
    clearDirty: () => terminal.clearDirty(),
    getGraphemeString: (row, col) => terminal.getGraphemeString(row, col),
  };
}
