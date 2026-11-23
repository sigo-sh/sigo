// 字体 family 名常量（纯模块，不拉 expo-font）：原生导航栏这类只认 style 的落点按名点字重（SIGLA-1696）。
/** className 侧点名用的 family 名（= `fonts.ts` 里 useFonts 注册的 key，两边必须逐字一致）。 */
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
