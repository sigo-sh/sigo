// 唯一 import nativewind 的主题文件：`vars()` 把调色板编码成 CSS 变量，挂在 ThemeProvider 根 View 上。
// 两档各建一次，切换主题只是换根 View 的 style 引用。
import { vars } from "nativewind";

import { generatedPalettes } from "./palette.generated";
import type { ResolvedTheme } from "./themePreference";
import { toThemeVars } from "./themeVars";

export const themeVarStyles: Record<ResolvedTheme, ReturnType<typeof vars>> = {
  dark: vars(toThemeVars(generatedPalettes.dark)),
  light: vars(toThemeVars(generatedPalettes.light)),
};
