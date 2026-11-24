/** mobile 的渲染主题。Herdbeat 默认深色工作台；系统给 light 时跟随。 */
export type ResolvedTheme = "dark" | "light";

/**
 * OS appearance → 渲染主题。RN `useColorScheme()` 返回 null（未挂原生模块 / 首帧）时回落 dark，
 * 与 Herdbeat 现有工作台一致，避免先白闪再变暗。
 */
export function resolveTheme(scheme: "dark" | "light" | null | undefined): ResolvedTheme {
  return scheme === "light" ? "light" : "dark";
}
