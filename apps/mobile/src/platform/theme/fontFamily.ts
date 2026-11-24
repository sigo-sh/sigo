/** 字体 family 名（= fonts.ts 里 useFonts 注册的 key；tailwind.config.js 逐字引用）。 */
export const FONT_FAMILY = {
  sans: {
    400: "HankenGrotesk_400Regular",
    500: "HankenGrotesk_500Medium",
    600: "HankenGrotesk_600SemiBold",
    700: "HankenGrotesk_700Bold",
    800: "HankenGrotesk_800ExtraBold",
  },
  mono: {
    400: "JetBrainsMono_400Regular",
    500: "JetBrainsMono_500Medium",
    600: "JetBrainsMono_600SemiBold",
    700: "JetBrainsMono_700Bold",
  },
} as const;
