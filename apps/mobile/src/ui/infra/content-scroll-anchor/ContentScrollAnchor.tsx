// 屏的主滚动容器锚：Berth 的 iOS 实现依赖自家 native-stack 原生模块；
// Herdbeat 没有该模块，两端原样渲染子树。接导航栈后只在 `.ios.tsx` 补原生登记，调用点不变。
import type { ReactNode } from "react";

export function ContentScrollAnchor({ children }: { readonly children: ReactNode }) {
  return children;
}
