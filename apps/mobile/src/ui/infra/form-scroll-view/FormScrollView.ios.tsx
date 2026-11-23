// iOS 版 FormScrollView（SIGLA-2153）：键盘避让交给 RN 原生 `automaticallyAdjustKeyboardInsets`。
//
// 为什么不走 keyboard-controller：透明玻璃头下（`contentInsetAdjustmentBehavior="automatic"`）静止 offset 是
// `-adjustedContentInset.top`，keyboard-controller 按 0 基准写回 offset，聚焦即把内容推进头下（实测 -116pt）。
// 原生开关只改底部 inset 与相对滚动量，不碰系统让出的顶部 inset；遮挡按滚动容器自身下沿算，吸底 footer 天然不挡，
// 故 `bottomOffset` 在 iOS 无需传、传了也忽略。
import { ScrollView } from "react-native";

import type { FormScrollViewProps } from "./formScrollViewProps";

export function FormScrollView({ bottomOffset: _bottomOffset, ...props }: FormScrollViewProps) {
  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      {...props}
    />
  );
}
