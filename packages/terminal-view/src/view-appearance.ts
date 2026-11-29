// 外观与尺寸（SIGO-182）：字体、主题与默认底色的部分更新，格子度量，以及整份推给渲染器的外观。
import { applyAppearanceUpdate, DEFAULT_APPEARANCE, parseThemeColor } from "./appearance.ts";
import type { TerminalAppearance, TerminalAppearanceUpdate } from "./appearance.ts";
import { measureCell } from "./metrics.ts";
import type { ExternalTerminalModel } from "./model.ts";
import type { CellMetrics } from "./pointer/paint.ts";
import { modelColors } from "./view-look.ts";
import type { ViewRenderer } from "./view-renderer.ts";

/** 一次外观更新的结果：有没有变、字体变了没、主题变了没。 */
export interface AppearanceChange {
  readonly changed: boolean;
  readonly fontChanged: boolean;
  readonly themeChanged: boolean;
}

export class ViewAppearance {
  readonly #renderer: ViewRenderer;
  readonly #terminal: ExternalTerminalModel;
  #appearance: TerminalAppearance;
  /** 覆盖默认底色（窗格卡片表面）；undefined 时跟主题。只影响渲染器，不改终端状态。 */
  #surface: string | undefined;
  /** 视图自己量的格子（字体变了重量）。 */
  #cell: CellMetrics;

  constructor(
    renderer: ViewRenderer,
    terminal: ExternalTerminalModel,
    update: TerminalAppearanceUpdate | undefined,
  ) {
    this.#renderer = renderer;
    this.#terminal = terminal;
    this.#appearance = applyAppearanceUpdate(DEFAULT_APPEARANCE, update ?? {});
    this.#cell = measureCell(this.#appearance.fontFamily, this.#appearance.fontSize);
    // 屏幕镜像按颜色来源保存格子：先把主题色交给它，内容不动。
    terminal.setColors(modelColors(this.#appearance.theme));
  }

  get appearance(): TerminalAppearance {
    return this.#appearance;
  }

  get cell(): CellMetrics {
    return this.#cell;
  }

  /** 部分更新外观；字体变了要同步输入框字号，主题变了要把主题色交给屏幕镜像。 */
  update(input: TerminalAppearanceUpdate): AppearanceChange {
    const previous = this.#appearance;
    const next = applyAppearanceUpdate(previous, input);
    const fontChanged =
      next.fontFamily !== previous.fontFamily || next.fontSize !== previous.fontSize;
    const themeChanged = next.theme !== previous.theme;
    if (
      !fontChanged &&
      !themeChanged &&
      next.cursorStyle === previous.cursorStyle &&
      next.cursorBlink === previous.cursorBlink
    ) {
      return { changed: false, fontChanged: false, themeChanged: false };
    }
    this.#appearance = next;
    if (fontChanged) this.#cell = measureCell(next.fontFamily, next.fontSize);
    // 屏幕镜像按颜色来源保存格子：换主题只换解析用的主题色，内容不动。
    if (themeChanged) this.#terminal.setColors(modelColors(next.theme));
    return { changed: true, fontChanged, themeChanged };
  }

  /** 只换渲染器的默认底色；颜色没变返回 false。 */
  setSurface(color: string): boolean {
    const next = parseThemeColor(color);
    if (next === this.#surface) return false;
    this.#surface = next;
    return true;
  }

  /** 把外观推给渲染器，并按格子度量铺好容器的 CSS 尺寸。`resuming`：显示时重建被释放的画布。 */
  configure(cols: number, rows: number, focused: boolean, resuming = false): void {
    this.#renderer.configure(
      {
        cols,
        rows,
        cell: this.#cell,
        appearance: this.#appearance,
        surface: this.#surface,
        focused,
      },
      resuming,
    );
  }
}
