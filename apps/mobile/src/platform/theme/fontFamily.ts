/**
 * 等宽字体 family 名（= fonts.ts 里 useFonts 注册的 key；tailwind.config.js 逐字引用）。
 * sans 用系统字体（iOS SF、Android Roboto），不注册自定义 sans。
 */
export const FONT_FAMILY = {
  mono: {
    400: "JetBrainsMono_400Regular",
    500: "JetBrainsMono_500Medium",
    600: "JetBrainsMono_600SemiBold",
    700: "JetBrainsMono_700Bold",
  },
} as const;
