import type { ReactNode } from "react";
import { Platform, useColorScheme, View } from "react-native";

import { paletteFor } from "./palette.ts";
import { resolveTheme, type ResolvedTheme } from "./themePreference.ts";
import { PlatformContext, ThemeContext, type MobilePlatform } from "./themeState.ts";
import { themeVarStyles } from "./themeVarStyles.ts";

/** 当前进程的平台：调色板与字号阶梯按它选 ios / android 一份。 */
const PLATFORM: MobilePlatform = Platform.OS === "android" ? "android" : "ios";

/**
 * 主题根：把 OS appearance 解析成 dark / light，按平台给子树打上对应档的 CSS 变量。
 * `className` 侧吃 `vars()`，imperative 侧吃 `useThemeColors()`，两侧同一份生成调色板。
 */
export function ThemeProvider({ children }: { readonly children: ReactNode }) {
  const scheme = useColorScheme();
  const theme = resolveTheme(scheme);
  return (
    <PlatformContext value={PLATFORM}>
      <ThemeContext value={theme}>
        <View
          testID="theme-root"
          className="flex-1 bg-surface-canvas"
          style={themeVarStyles[PLATFORM][theme]}
        >
          {children}
        </View>
      </ThemeContext>
    </PlatformContext>
  );
}

/** 供 native chrome（状态栏 / 键盘）取当前背景色，避免与页面底色脱节。 */
export function themeBackground(theme: ResolvedTheme): string {
  return paletteFor(theme, PLATFORM).surfaceCanvas;
}
