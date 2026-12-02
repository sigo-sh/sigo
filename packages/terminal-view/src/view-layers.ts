// 交互图层与画面外围（SIGO-185 / SIGO-193）：选区、悬停链接、滚动条、预编辑、预测与回看搜索整份推给渲染器，
// 与上次一样就不推；kitty 图片按格子摆好。
import { buildOverlay, sameOverlay } from "./external-overlay.ts";
import type { ImageLayer } from "./images.ts";
import type { Preedit } from "./input/backend.ts";
import type {
  ExternalRendererOverlay,
  ExternalTerminalRenderer,
  TerminalModel,
  TerminalPrediction,
} from "./model.ts";
import type { ViewportLink } from "./pointer/link-hover.ts";
import type { CellMetrics } from "./pointer/paint.ts";
import type { ViewportSelection } from "./pointer/selection.ts";

/** 一帧的视图状态：图层所需的全部输入都在这里，图层自己不回读视图。 */
export interface LayerFrame {
  readonly terminal: TerminalModel;
  readonly cols: number;
  readonly rows: number;
  readonly cell: CellMetrics;
  readonly offset: number;
  /** 亚行滚动（SIGO-192）：在 `offset` 之上再往上滚的行数（0 ≤ fraction < 1）。 */
  readonly fraction: number;
  readonly selection: ViewportSelection | null;
  readonly link: ViewportLink | null;
  /** 组合中的预编辑串；不在组合中为 null。 */
  readonly preedit: Preedit | null;
  /** 视口里的搜索匹配（视口坐标）。 */
  readonly matches: { readonly spans: Uint32Array; readonly active: number } | null;
}

export class ViewLayers {
  readonly #renderer: ExternalTerminalRenderer;
  readonly #images: ImageLayer;
  /** 上次推给渲染器的交互图层（没变就不再推）。 */
  #overlay: ExternalRendererOverlay | undefined;
  /** 本地预测回显（SIGO-191，宿主算好）：随交互图层推给渲染器。 */
  #prediction: TerminalPrediction | null = null;
  /** 最近一帧的滚动条不透明度（图层在帧外推送时沿用）。 */
  #scrollbarOpacity = 0;

  constructor(renderer: ExternalTerminalRenderer, images: ImageLayer) {
    this.#renderer = renderer;
    this.#images = images;
  }

  setPrediction(prediction: TerminalPrediction | null): void {
    this.#prediction = prediction;
  }

  /** 每帧从指针层取一次滚动条不透明度；帧外的图层推送沿用这个值。 */
  nextScrollbarOpacity(opacity: number): void {
    this.#scrollbarOpacity = opacity;
  }

  /** 把交互图层整份推给渲染器；与上次一样就不推。 */
  publish(frame: LayerFrame, force = false): void {
    const { width, height } = frame.cell;
    const cursor = frame.terminal.getCursor();
    const next = buildOverlay({
      terminal: frame.terminal,
      cols: frame.cols,
      rows: frame.rows,
      offset: frame.offset,
      cellWidth: width,
      cellHeight: height,
      selection: frame.selection,
      link: frame.link,
      scrollbarOpacity: this.#scrollbarOpacity,
      preedit: frame.preedit && {
        value: frame.preedit,
        col: cursor.x,
        row: cursor.y + frame.offset,
      },
      prediction: this.#prediction,
      fraction: frame.fraction,
      matches: frame.matches,
    });
    if (!force && this.#overlay && sameOverlay(this.#overlay, next)) return;
    this.#overlay = next;
    this.#renderer.overlay(next);
  }

  /** kitty 图片图层（SIGO-193）：按格子与回看偏移摆图。 */
  syncImages(frame: LayerFrame): void {
    const { width, height } = frame.cell;
    this.#images.sync(frame.terminal.images?.(), {
      cellWidth: width,
      cellHeight: height,
      cols: frame.cols,
      rows: frame.rows,
      offset: frame.offset,
    });
  }
}
