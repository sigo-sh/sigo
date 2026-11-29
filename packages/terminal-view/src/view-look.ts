// 外观 → 屏幕镜像与渲染器要的颜色和度量：主题色转成 wasm 颜色，主题缺的颜色补默认值。
import { ANSI_SLOTS, wasmColor } from "./appearance.ts";
import type { TerminalAppearance, TerminalTheme } from "./appearance.ts";
import type { ExternalRendererLook, TerminalModelColors } from "./model.ts";
import type { CellMetrics } from "./pointer/paint.ts";

/** 主题没给时的默认底色、光标色与选区色（沿用 ghostty-web 渲染器的默认值，界面观感不变）。 */
const DEFAULT_BACKGROUND = "#1e1e1e";
const DEFAULT_CURSOR = "#ffffff";
const DEFAULT_SELECTION_BACKGROUND = "#d4d4d4";
const DEFAULT_SELECTION_FOREGROUND = "#1e1e1e";

/** 交给屏幕镜像的主题色：默认前景 + 16 色调色板（0 表示主题没给）。 */
export function modelColors(theme: TerminalTheme): TerminalModelColors {
  return {
    foreground: wasmColor(theme.foreground),
    palette: ANSI_SLOTS.map((slot) => wasmColor(theme[slot])),
  };
}

export interface RendererLookInput {
  readonly cols: number;
  readonly rows: number;
  readonly cell: CellMetrics;
  readonly appearance: TerminalAppearance;
  /** 覆盖默认底色（窗格卡片表面）；undefined 时跟主题。 */
  readonly surface: string | undefined;
  readonly focused: boolean;
  readonly dpr: number;
}

/** 推给渲染器的外观：网格行列、格子度量、字体、主题色（缺的补默认值）与光标状态。 */
export function rendererLook({
  cols,
  rows,
  cell,
  appearance,
  surface,
  focused,
  dpr,
}: RendererLookInput): ExternalRendererLook {
  const { width, height, baseline } = cell;
  const { theme, fontFamily, fontSize, cursorStyle } = appearance;
  const colors = modelColors(theme);
  return {
    cols,
    rows,
    cellWidth: width,
    cellHeight: height,
    baseline,
    dpr,
    fontFamily,
    fontSize,
    foreground: colors.foreground ?? 0,
    background: wasmColor(surface ?? theme.background ?? DEFAULT_BACKGROUND),
    cursor: wasmColor(theme.cursor ?? DEFAULT_CURSOR),
    palette: colors.palette ?? [],
    cursorStyle,
    focused,
    cursorBlink: appearance.cursorBlink,
    selectionBackground: wasmColor(theme.selectionBackground ?? DEFAULT_SELECTION_BACKGROUND),
    selectionForeground: wasmColor(theme.selectionForeground ?? DEFAULT_SELECTION_FOREGROUND),
  };
}
