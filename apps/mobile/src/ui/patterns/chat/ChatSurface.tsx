// 会话界面外壳：顶部常驻横幅 + 滚动区 + 贴底尾部。尾部绝对贴底，量到的高度交给列表当 insetBottom。
import { useState, type ReactNode } from "react";
import { View } from "react-native";

/** 底栏首帧量到之前的占位高度（单行胶囊 + 安全区的量级）。 */
const FOOTER_ESTIMATE = 102;

export function ChatSurface({
  banner,
  footer,
  children,
}: {
  readonly banner?: ReactNode;
  readonly footer: ReactNode;
  /** 滚动区；参数 = 当前量到的尾部高度（喂给列表的 `insetBottom`）。 */
  readonly children: (footerHeight: number) => ReactNode;
}) {
  const [footerHeight, setFooterHeight] = useState(FOOTER_ESTIMATE);
  return (
    <View className="flex-1">
      {banner}
      <View className="flex-1">
        {children(footerHeight)}
        <View className="absolute inset-x-0 bottom-0">
          <View
            className="bg-surface-canvas"
            onLayout={(event) => setFooterHeight(event.nativeEvent.layout.height)}
          >
            {footer}
          </View>
        </View>
      </View>
    </View>
  );
}
