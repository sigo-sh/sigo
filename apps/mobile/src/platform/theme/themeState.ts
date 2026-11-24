import { createContext, use } from "react";

import type { ResolvedTheme } from "./themePreference.ts";

/**
 * 当前渲染主题的发布态。默认 dark = Herdbeat 工作台；`ThemeProvider` 用 OS appearance 覆盖它。
 * 这里刻意没有持久化 / 选择界面：当前 App 没有主题设置入口，最小状态即可。
 */
export const ThemeContext = createContext<ResolvedTheme>("dark");

export function useResolvedTheme(): ResolvedTheme {
  return use(ThemeContext);
}
