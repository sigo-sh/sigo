// 全 App 唯一的 sonner `<Toaster/>` 挂载点（SIGLA-623）。
//
// 🔒 `fullWindowOverlay` 取值由 SIGLA-623 在 iOS simulator 实测产出，不得照抄默认值 `true`：
// sonner-native 在 iOS 默认把 Toaster 包进 `react-native-screens` 的 `FullWindowOverlay`（独立 UIWindow，
// 恒盖住包括原生 sheet 在内的所有内容）；历史：ADR-0063 曾在 RN 0.81.4 基线判它出局（失效面是「包住
// 当年的 gorhom BottomSheetModal」），RN 0.86.3 基线由本票重测推翻。
import { Toaster } from "sonner-native";

import { connectFeedbackToastBody } from "./feedback";
import { FeedbackToastBody } from "./FeedbackToastBody";

// toast 主体经注入交给反馈门面（门面不 import ui，见 feedback.tsx 文件头）：本模块随 RootLayout 冷启加载即接上。
connectFeedbackToastBody((message, severity) => (
  <FeedbackToastBody message={message} severity={severity} />
));

export function FeedbackToaster() {
  return (
    <Toaster
      position="bottom-center"
      // 旧浮层 `absolute bottom-6`（NativeWind rem=14 ⇒ 21pt）；sonner 的 offset 直接落到底部 inset。
      offset={21}
      // 旧浮层 `left-4 right-4`（16pt 边距）：Positioner 容器 `width:100%` + 水平 padding。
      positionerStyle={{ paddingHorizontal: 16 }}
      fullWindowOverlay={FULL_WINDOW_OVERLAY}
    />
  );
}

// 由 SIGLA-623 设备实测决定（见证据 comment）。默认走 FullWindowOverlay（iOS-only），Android 无论取值
// 都走 sonner 自带的 elevation（FullWindowOverlay 在非 iOS 退化成透传）。
const FULL_WINDOW_OVERLAY = true;
