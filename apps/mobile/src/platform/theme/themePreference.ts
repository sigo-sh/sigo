// 主题偏好的纯领域层——零 RN / 零 store 依赖，可直接单测（ADR-0051 选层：纯函数进单测）。
//
// 两个概念别混：
//   ThemePreference = **用户持久化的选择**（system / light / dark）
//   ResolvedTheme   = **当前实际渲染**的主题（light / dark）——第三方 UI（Reown AppKit / TradingView）
//                     与 imperative RN token 都消费它。
export const THEME_PREFERENCES = ["system", "light", "dark"] as const;

export type ThemePreference = (typeof THEME_PREFERENCES)[number];
export type ResolvedTheme = "light" | "dark";

// OS appearance 读不出来（Appearance.getColorScheme() 返回 null，如未挂原生模块）时的兜底。
// 取 dark = App 上线以来的既有外观，避免首帧从白闪到暗。
const FALLBACK_SYSTEM_THEME: ResolvedTheme = "dark";

export function isThemePreference(value: unknown): value is ThemePreference {
  return typeof value === "string" && (THEME_PREFERENCES as readonly string[]).includes(value);
}

/**
 * 持久值清洗。无值 / 非法值 / 读失败（storage 抛错后传进来的 undefined）一律回落 `system`——
 * bootstrap 绝不能因为读不到主题偏好而卡住或崩掉（AC：读取失败安全降级并继续启动）。
 */
export function resolvePersistedThemePreference(value: unknown): ThemePreference {
  return isThemePreference(value) ? value : "system";
}

/** preference + OS appearance → 实际渲染主题。显式 light / dark 完全不看 OS。 */
export function resolveTheme(
  preference: ThemePreference,
  systemScheme: ResolvedTheme | null | undefined,
): ResolvedTheme {
  if (preference !== "system") return preference;
  return systemScheme ?? FALLBACK_SYSTEM_THEME;
}
