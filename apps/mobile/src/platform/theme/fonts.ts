// 字体只装设计稿实际用到的字重：sans 400–800、mono 400–700。
// 加载失败不阻塞启动：字体是纯装饰，回落系统字体继续跑（与 Berth 的门控一致）。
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

import { FONT_FAMILY } from "./fontFamily.ts";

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
  return loaded || error !== null;
}
