import { paletteFor, type ThemePalette } from "./palette.ts";
import { useMobilePlatform, useResolvedTheme } from "./themeState.ts";

/** imperative 侧读色的唯一入口（RN style / icon color / 原生控件 tint）。 */
export function useThemeColors(): ThemePalette {
  return paletteFor(useResolvedTheme(), useMobilePlatform());
}
