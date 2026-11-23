import { useEffect } from "react";

import { shellAdapter } from "./shellAdapter";

/**
 * 页头以外兼任窗口标题栏的区域（侧栏顶部行、面板上方留白、右侧详情栏 tab 行）要挂的 props
 *（ADR-0210 §6）：只标拖动区。
 * 红绿灯嵌在侧栏左上角（native 位置，见 desktop-bridge 常量），不靠 padding 让位。
 * web 壳返回空对象，DOM 与改动前一字不差。
 */
export function dragRegionProps(): { "data-window-drag"?: "" } {
  return shellAdapter().titleBar ? { "data-window-drag": "" } : {};
}

/**
 * AppShell 根要挂的 props：标记「页头兼任标题栏」。有了它，所有 `PageHeader` 的首行（标题行）
 * 由 CSS 统一设成拖动区（`App.css`），页面不必各自挂 `dragRegionProps`。web 壳返回空对象。
 */
export function windowChromeProps(): { "data-window-chrome"?: "" } {
  return shellAdapter().titleBar ? { "data-window-chrome": "" } : {};
}

/** 明暗主题 → 窗口控制按钮配色（Windows titleBarOverlay）。同步外部系统，故用 effect。 */
export function useSyncTitleBarColorScheme(theme: "dark" | "light"): void {
  const titleBar = shellAdapter().titleBar;
  useEffect(() => {
    titleBar?.syncColorScheme(theme);
  }, [titleBar, theme]);
}
