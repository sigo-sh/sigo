// Space 首字母方块：四色（绿 / 青 / 粉 / 琥珀）取自 tile-1…4 槽。
// iOS 画板是 36pt 圆角 10 的方块，Android 画板是 40dp 圆形；形状按平台，色值只走 token。
import { Text, View } from "react-native";

import { useMobilePlatform } from "../../../platform/theme/themeState.ts";

export type SpaceTileTone = 1 | 2 | 3 | 4;

const TONE_CLASS = {
  1: { bg: "bg-tile-1", text: "text-tile-1-foreground" },
  2: { bg: "bg-tile-2", text: "text-tile-2-foreground" },
  3: { bg: "bg-tile-3", text: "text-tile-3-foreground" },
  4: { bg: "bg-tile-4", text: "text-tile-4-foreground" },
} as const satisfies Record<SpaceTileTone, { readonly bg: string; readonly text: string }>;

const SHAPE = {
  ios: { box: "h-[36px] w-[36px] rounded-[10px]", weight: "font-semibold" },
  android: { box: "h-[40px] w-[40px] rounded-full", weight: "font-medium" },
} as const;

/** 同一个 Space 永远同色：按名字的码点和取模。 */
export function spaceTileTone(key: string): SpaceTileTone {
  let sum = 0;
  for (const char of key) sum += char.codePointAt(0) ?? 0;
  return ((sum % 4) + 1) as SpaceTileTone;
}

export function SpaceTile({ letter, tone }: { letter: string; tone: SpaceTileTone }) {
  const shape = SHAPE[useMobilePlatform()];
  return (
    <View
      accessible={false}
      className={`items-center justify-center ${shape.box} ${TONE_CLASS[tone].bg}`}
    >
      <Text className={`text-title ${shape.weight} ${TONE_CLASS[tone].text}`}>{letter}</Text>
    </View>
  );
}
