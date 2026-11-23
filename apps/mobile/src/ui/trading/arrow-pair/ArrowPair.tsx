// 自建原语 · 涨跌方向箭头对（SIGLA-803）—— 对照设计稿 `screen-colors.jsx` `ArrowPair`：
// Preferences 入口行与 Colors 屏 Direction 选项共用，一眼看出「涨用什么色 / 跌用什么色」。
import { View } from "react-native";
import { Path, Svg } from "react-native-svg";

interface ArrowPairProps {
  /** 涨色（--long 口径） */
  up: string;
  /** 跌色（--short 口径） */
  down: string;
  size?: number;
}

export function ArrowPair({ up, down, size = 18 }: ArrowPairProps) {
  return (
    <View className="flex-row items-center">
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
          d="M12 20V5M12 5l-5 5M12 5l5 5"
          stroke={up}
          strokeWidth={2.4}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
          d="M12 4v15M12 19l-5-5M12 19l5-5"
          stroke={down}
          strokeWidth={2.4}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </View>
  );
}
