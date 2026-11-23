// 底座 · 主滚动容器锚（SIGLA-1721）：直接包住屏的主滚动容器（ScrollView / FlashList / FormScrollView），让导航栏
// 跟踪它的滚动；`Header large` 的屏必须用。滚动容器换代（加载态 → 列表）时每一代各包一只，锚随之挂载 / 卸载。
// Android 与 vitest 走本文件：无大标题、无 content scroll view 概念，原样渲染子树。iOS 见 `ContentScrollAnchor.ios.tsx`。
import type { ReactNode } from "react";

export function ContentScrollAnchor({ children }: { readonly children: ReactNode }) {
  return children;
}
