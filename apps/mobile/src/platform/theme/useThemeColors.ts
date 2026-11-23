// imperative 侧读色的唯一入口（RN style / icon color / header tint / sheet chrome）。
// className 侧走 tailwind token（值由 `themeVarStyles` 打在根 View 上），两侧同源 `palette.ts`
// （取值来自生成的 `palette.generated.ts`）。
//
// ⚠️ 别再从别处 import 固定 palette：`darkPalette` / `lightPalette` / `paletteTable` 只准被本 hook、
// `themeVarStyles` 和测试引用，组件里直接引某一档 = 那处颜色永远不跟主题、不跟配色偏好走。
import { useColorPreference, useUpTone } from "@sigla/trade-settings";

import { paletteTable, type ScreenSurface, type SurfaceLevel, type ThemePalette } from "./palette";
import { useResolvedTheme, useScreenSurface, useSurfaceLevel } from "./themeState";

/**
 * 涨跌六槽随配色偏好走（SIGLA-801）：查预算表，非渲染期重算。
 * 屏型与层级取所在子树（`Screen` / sheet 内为 elevated）；子树之外要画 sheet 外壳的宿主显式传 `scope`。
 */
export function useThemeColors(scope?: {
  readonly surface?: ScreenSurface;
  readonly level?: SurfaceLevel;
}): ThemePalette {
  const theme = useResolvedTheme();
  const preference = useColorPreference();
  const upTone = useUpTone();
  const surface = useScreenSurface();
  const level = useSurfaceLevel();
  return paletteTable[scope?.surface ?? surface][scope?.level ?? level][theme][preference][upTone];
}
