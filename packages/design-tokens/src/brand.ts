import { WEB } from "./primitives.ts";

/**
 * 品牌标识色 = 语义 `accent` 的 Desk / Web 值（靛蓝）。
 * 给拿不到 CSS 变量的地方取字面量，例如非 macOS 平台的桌面托盘图标（主进程）。
 */
export const BRAND_ACCENT: { readonly light: string; readonly dark: string } = {
  light: WEB.light.accent,
  dark: WEB.dark.accent,
};

export const BRAND_ACCENT_USAGE =
  "Brand mark outside the renderer (desktop tray icon outside macOS). UI code uses the accent token." as const;
