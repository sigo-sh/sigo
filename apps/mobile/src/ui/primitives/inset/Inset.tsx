// 横向内缩容器：统一列表 / 区块左右留白（16px，`px-gutter`）。
import type { ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";

interface InsetProps {
  readonly children: ReactNode;
  /** 只收布局类（gap / flex / 外边距），左右留白归本原语。 */
  readonly className?: string;
  readonly style?: StyleProp<ViewStyle>;
}

export function Inset({ children, className, style }: InsetProps) {
  return (
    <View className={`px-gutter ${className ?? ""}`} style={style}>
      {children}
    </View>
  );
}
