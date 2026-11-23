// 会话界面外壳（统一聊天界面 ADR-0365 §4，mobile）：顶部常驻横幅（安全条等，不随列表滚）+ 滚动区（列表）+ 贴底尾部。
// 列表本身由壳注入（继续用 FlashList `ThreadList`）；尾部绝对贴底，量到的高度交给列表当 `insetBottom`
// （children 是渲染函数，首帧先用估算值，量到后重排）。
import { useState, type ReactNode } from "react";
import { View } from "react-native";

/** 底栏首帧量到之前的占位高度（单行胶囊 + 安全区的量级）。 */
const FOOTER_ESTIMATE = 102;

export function ChatSurface({
  banner,
  footer,
  children,
}: {
  /** 列表上方的常驻横幅（不滚动）。 */
  readonly banner?: ReactNode;
  /** 贴底的尾部（请求横幅 / 输入框 / 只读提示）。 */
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
            className="bg-background"
            onLayout={(event) => setFooterHeight(event.nativeEvent.layout.height)}
          >
            {footer}
          </View>
        </View>
      </View>
    </View>
  );
}
