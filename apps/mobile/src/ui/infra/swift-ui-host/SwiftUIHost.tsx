// SwiftUI 宿主单门：`src/ui` 里的 iOS 原生控件一律经这里托 SwiftUI。
//
// 固定 `ignoreSafeArea="all"`：内嵌控件的位置只由 RN 布局决定，安全区避让归屏级容器。
// 主题跟随 App 外观。本文件之外不要直接 import `@expo/ui/swift-ui` 的 Host。
import { Host, type HostProps } from "@expo/ui/swift-ui";

import { useResolvedTheme } from "../../../platform/theme/themeState.ts";

export type SwiftUIHostProps = Omit<HostProps, "ignoreSafeArea" | "colorScheme">;

export function SwiftUIHost(props: SwiftUIHostProps) {
  const theme = useResolvedTheme();
  return <Host {...props} ignoreSafeArea="all" colorScheme={theme} />;
}
