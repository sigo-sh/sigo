import { generatedPalettes, type GeneratedThemePalette } from "./palette.generated.ts";
import type { ResolvedTheme } from "./themePreference.ts";

/** 调色板键 = className token 的 camelCase（`fill-2` → `fill2`）。 */
export type ThemePalette = GeneratedThemePalette;

export function paletteFor(theme: ResolvedTheme): ThemePalette {
  return generatedPalettes[theme];
}
