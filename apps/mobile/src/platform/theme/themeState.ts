import { createContext, use } from "react";

import type { ResolvedTheme } from "./themePreference.ts";

/** 调色板与字号阶梯按平台各出一份（token mode 的 platform 维）。 */
export type MobilePlatform = "ios" | "android";

/**
 * 当前渲染主题的发布态。默认 dark = Sigo 工作台；`ThemeProvider` 用 OS appearance 覆盖它。
 * 这里刻意没有持久化 / 选择界面：当前 App 没有主题设置入口，最小状态即可。
 */
export const ThemeContext = createContext<ResolvedTheme>("dark");

/** 当前平台；`ThemeProvider` 按 `Platform.OS` 覆盖。组件不判断平台，只经调色板取值。 */
export const PlatformContext = createContext<MobilePlatform>("ios");

export function useResolvedTheme(): ResolvedTheme {
  return use(ThemeContext);
}

export function useMobilePlatform(): MobilePlatform {
  return use(PlatformContext);
}
