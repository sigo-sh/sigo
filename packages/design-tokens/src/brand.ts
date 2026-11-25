/**
 * 品牌标识色。设计稿里的 `--accent`（桌面画板）/ `--tint`（iOS 画板）浅色值。
 * 不是语义 `primary`：Sigo 的 primary 是中性色，界面控件不用它；这里只给品牌标识用，
 * 例如非 macOS 平台的桌面托盘图标（主进程拿不到 CSS 变量，直接取字面量）。
 */
export const BRAND_ACCENT = { light: "#4F57D9" } as const;

export const BRAND_ACCENT_USAGE =
  "Brand mark only (desktop tray icon outside macOS). Not a UI accent; controls use semantic tokens." as const;
