// 渲染器接线（ADR-0018）：容器按网格铺好 CSS 尺寸，外观（字体、度量、颜色、焦点）整份推给渲染器。
import type { TerminalAppearance } from "./appearance.ts";
import type { ExternalTerminalRenderer } from "./model.ts";
import type { CellMetrics } from "./pointer/paint.ts";
import { rendererLook } from "./view-look.ts";

export interface RendererState {
  readonly cols: number;
  readonly rows: number;
  readonly cell: CellMetrics;
  readonly appearance: TerminalAppearance;
  /** 覆盖默认底色（窗格卡片表面）；undefined 时跟主题。 */
  readonly surface: string | undefined;
  readonly focused: boolean;
}

export class ViewRenderer {
  readonly #renderer: ExternalTerminalRenderer;
  readonly #screen: HTMLDivElement;

  constructor(renderer: ExternalTerminalRenderer, screen: HTMLDivElement) {
    this.#renderer = renderer;
    this.#screen = screen;
  }

  /** 按格子度量铺好容器尺寸，并把外观推给渲染器。 */
  configure(state: RendererState): void {
    const { width, height } = state.cell;
    this.#screen.style.width = `${state.cols * width}px`;
    this.#screen.style.height = `${state.rows * height}px`;
    this.#renderer.configure(
      rendererLook({
        cols: state.cols,
        rows: state.rows,
        cell: state.cell,
        appearance: state.appearance,
        surface: state.surface,
        focused: state.focused,
        dpr: window.devicePixelRatio || 1,
      }),
    );
  }
}
