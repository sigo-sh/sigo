import type { ReactNode } from "react";
import { useColorScheme, View } from "react-native";

import { paletteFor } from "./palette";
import { resolveTheme } from "./themePreference";
import { ThemeContext } from "./themeState";
import { themeVarStyles } from "./themeVarStyles";

/**
 * 主题根：把 OS appearance 解析成 dark / light，并给子树打上对应档的 CSS 变量。
 * `className` 侧吃 `vars()`，imperative 侧吃 `useThemeColors()`，两侧同一份生成调色板。
 */
export function ThemeProvider({ children }: { readonly children: ReactNode }) {
  const scheme = useColorScheme();
  const theme = resolveTheme(scheme);
  return (
    <ThemeContext value={theme}>
      <View
        testID="theme-root"
        className="flex-1 bg-background"
        style={themeVarStyles[theme]}
      >
        {children}
      </View>
    </ThemeContext>
  );
}

/** 供 native chrome（状态栏 / 键盘）取当前背景色，避免与页面底色脱节。 */
export function themeBackground(theme: "dark" | "light"): string {
  return paletteFor(theme).background;
}
