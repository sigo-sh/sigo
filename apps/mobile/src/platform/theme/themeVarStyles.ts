// 唯一 import nativewind 的主题文件：`vars()` 把调色板编码成 CSS 变量，挂在 ThemeProvider 根 View 上。
// 每个平台两档各建一次，切换主题只是换根 View 的 style 引用。
import { vars } from "nativewind";

import { generatedPalettes } from "./palette.generated.ts";
import type { ResolvedTheme } from "./themePreference.ts";
import type { MobilePlatform } from "./themeState.ts";
import { toThemeVars } from "./themeVars.ts";

export const themeVarStyles: Record<
  MobilePlatform,
  Record<ResolvedTheme, ReturnType<typeof vars>>
> = {
  ios: {
    dark: vars(toThemeVars(generatedPalettes.ios.dark)),
    light: vars(toThemeVars(generatedPalettes.ios.light)),
  },
  android: {
    dark: vars(toThemeVars(generatedPalettes.android.dark)),
    light: vars(toThemeVars(generatedPalettes.android.light)),
  },
};
