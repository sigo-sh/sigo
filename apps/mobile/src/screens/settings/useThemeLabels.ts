import { useLingui } from "@lingui/react/macro";

import type { ThemePreference } from "../../platform/theme/themePreference";

/**
 * 主题三档的人话标签（Settings 根页 Appearance 行值与 Appearance 页 Theme 行 / sheet 共用）。
 * msgctxt 是必要的：System / Light / Dark 都是裸单词，"Light" 尤其会与「轻/浅」的其他义项撞 key（SIGLA-530 同型）。
 */
export function useThemeLabels(): Record<ThemePreference, string> {
  const { t } = useLingui();
  return {
    system: t({ message: "System", context: "theme-preference" }),
    light: t({ message: "Light", context: "theme-preference" }),
    dark: t({ message: "Dark", context: "theme-preference" }),
  };
}
