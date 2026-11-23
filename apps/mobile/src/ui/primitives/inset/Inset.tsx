// 自建原语 · 横向内缩容器（mobile-ui-kit issue 03）—— 对照 ui.jsx `Inset`：统一列表/区块左右留白（16px）。
import type { ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";

export function Inset({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View className="px-gutter" style={style}>
      {children}
    </View>
  );
}
