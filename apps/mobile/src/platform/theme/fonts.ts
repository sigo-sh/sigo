// 字体真相源 —— 设计稿 `https://github.com/berthlab/berth/blob/design-legacy-final/docs/design-system/Berth/src/ui.jsx` 的两行常量：
//   SANS = "Hanken Grotesk, system-ui, sans-serif"
//   MONO = "JetBrains Mono, ui-monospace, monospace"
// 在此之前 App 全程系统字体（iOS = SF），数字也不是等宽字形。
//
// **为什么字重要各自成家族**：RN 的 `fontWeight` 只在系统字体上做合成；自定义字体必须把每个字重
// 当独立 family 注册、再由 className 精确点名。故 `tailwind.config.js` 把 `font-semibold` 这类
// 字重工具类直接映到对应 face（见该文件的 siglaTypography 插件），调用点一个字都不用改。
//
// 加载是异步的：门在 `boot/MobileBootstrapProvider`，与 locale / 主题 / 交易偏好同一道
// hydration 闸——否则会先用 SF 渲染一帧再跳成 Hanken（闪字）。

// 字体资产走 import（而非 `require`）：`require()` 的返回值是 any，9 个字重会各污染一条
// no-unsafe-assignment。类型由 `src/types/assets.d.ts` 的 `*.ttf` 垫片给出。
import HankenGrotesk_400Regular from "@expo-google-fonts/hanken-grotesk/400Regular/HankenGrotesk_400Regular.ttf";
import HankenGrotesk_500Medium from "@expo-google-fonts/hanken-grotesk/500Medium/HankenGrotesk_500Medium.ttf";
import HankenGrotesk_600SemiBold from "@expo-google-fonts/hanken-grotesk/600SemiBold/HankenGrotesk_600SemiBold.ttf";
import HankenGrotesk_700Bold from "@expo-google-fonts/hanken-grotesk/700Bold/HankenGrotesk_700Bold.ttf";
import HankenGrotesk_800ExtraBold from "@expo-google-fonts/hanken-grotesk/800ExtraBold/HankenGrotesk_800ExtraBold.ttf";
import JetBrainsMono_400Regular from "@expo-google-fonts/jetbrains-mono/400Regular/JetBrainsMono_400Regular.ttf";
import JetBrainsMono_500Medium from "@expo-google-fonts/jetbrains-mono/500Medium/JetBrainsMono_500Medium.ttf";
import JetBrainsMono_600SemiBold from "@expo-google-fonts/jetbrains-mono/600SemiBold/JetBrainsMono_600SemiBold.ttf";
import JetBrainsMono_700Bold from "@expo-google-fonts/jetbrains-mono/700Bold/JetBrainsMono_700Bold.ttf";
import { useFonts } from "expo-font";

import { FONT_FAMILY } from "./fontFamily";

/**
 * 全 App 字体加载。只装设计稿实际用到的字重（sans 400–800、mono 400–700），
 * 不整包塞进 bundle。
 */
export function useAppFonts(): boolean {
  const [loaded, error] = useFonts({
    [FONT_FAMILY.sans[400]]: HankenGrotesk_400Regular,
    [FONT_FAMILY.sans[500]]: HankenGrotesk_500Medium,
    [FONT_FAMILY.sans[600]]: HankenGrotesk_600SemiBold,
    [FONT_FAMILY.sans[700]]: HankenGrotesk_700Bold,
    [FONT_FAMILY.sans[800]]: HankenGrotesk_800ExtraBold,
    [FONT_FAMILY.mono[400]]: JetBrainsMono_400Regular,
    [FONT_FAMILY.mono[500]]: JetBrainsMono_500Medium,
    [FONT_FAMILY.mono[600]]: JetBrainsMono_600SemiBold,
    [FONT_FAMILY.mono[700]]: JetBrainsMono_700Bold,
  });
  // 装载失败**不能**把启动卡死：这个返回值是 `MobileBootstrapProvider` 的放行门，
  // `useFonts` 出错时 `loaded` 永远是 false，用户会永远停在无文案的 spinner 上。
  // 字体是纯装饰，失败时回落系统字体继续跑。
  return loaded || error !== null;
}
