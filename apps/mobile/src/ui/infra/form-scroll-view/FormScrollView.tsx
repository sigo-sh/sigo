// 全屏表单的滚动容器 —— 键盘升起时把聚焦的输入滚进可视区。
// Sigo 不引入 react-native-keyboard-controller：iOS 交给 RN 原生
// `automaticallyAdjustKeyboardInsets`；Android 依赖窗口 `adjustResize` + 壳层 KeyboardAvoidingView。
// 两个默认值收在本件里：键盘在场时按钮一次点中、滚动即收键盘。
import { Platform, ScrollView, View } from "react-native";

import { useHomeTabBottomInset } from "../../patterns/home-tab-bar/homeTabContext.ts";
import type { FormScrollViewProps } from "./formScrollViewProps.ts";

export function FormScrollView({ bottomOffset, children, ...props }: FormScrollViewProps) {
  const tabInset = useHomeTabBottomInset();
  // 保留 Berth 公开契约；Sigo 没有 keyboard-controller，底部遮挡由壳层处理。
  void bottomOffset;
  return (
    <ScrollView
      {...(Platform.OS === "ios" ? { automaticallyAdjustKeyboardInsets: true } : {})}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      {...props}
    >
      {children}
      {tabInset > 0 && <View accessible={false} style={{ height: tabInset }} />}
    </ScrollView>
  );
}
