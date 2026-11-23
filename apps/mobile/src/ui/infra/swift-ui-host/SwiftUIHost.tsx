// 底座 · SwiftUI 宿主单门（SIGLA-2153）：`src/ui` 里的 iOS 原生控件（Segmented / Toggle / Menu …）一律经这里托 SwiftUI。
//
// 🔒 固定 `ignoreSafeArea="all"`：`@expo/ui` 的 `Host` 默认尊重 safe area。控件被滚进透明玻璃头（`underHeader`）下时，
//    SwiftUI 会把内容往下推出头区，与 RN 布局脱钩——实测导入钱包页聚焦后 wrapper 上移 116pt、分段控件只移 16pt，
//    压在说明文字上。内嵌控件的位置只该由 RN 布局决定，安全区避让归屏级容器（`Screen` / 滚动容器的 automatic inset）。
// 主题跟随 App 外观（`useResolvedTheme`），调用点不再各取一遍。
// ESLint `SWIFT_UI_HOST_SINGLE_DOOR_BAN` 禁本文件之外 import `@expo/ui/swift-ui` 的 `Host`。
import { Host, type HostProps } from "@expo/ui/swift-ui";

import { useResolvedTheme } from "../../../platform/theme/themeState";

export type SwiftUIHostProps = Omit<HostProps, "ignoreSafeArea" | "colorScheme">;

export function SwiftUIHost(props: SwiftUIHostProps) {
  const theme = useResolvedTheme();
  return <Host {...props} ignoreSafeArea="all" colorScheme={theme} />;
}
