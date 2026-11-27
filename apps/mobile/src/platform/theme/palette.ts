import { generatedPalettes, type GeneratedThemePalette } from "./palette.generated.ts";
import type { ResolvedTheme } from "./themePreference.ts";
import type { MobilePlatform } from "./themeState.ts";

/** 调色板键 = className token 的 camelCase（`fill-regular` → `fillRegular`）。 */
export type ThemePalette = GeneratedThemePalette;

export function paletteFor(theme: ResolvedTheme, platform: MobilePlatform): ThemePalette {
  return generatedPalettes[platform][theme];
}

/** 两端四档都有值的调色板键；按键名动态取色的地方用它，拿到的一定是 string。 */
export type ThemeColorKey = {
  [Key in keyof ThemePalette]-?: undefined extends ThemePalette[Key] ? never : Key;
}[keyof ThemePalette];
