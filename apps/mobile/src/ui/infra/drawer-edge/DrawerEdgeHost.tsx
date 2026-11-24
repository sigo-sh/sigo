// 全局抽屉左边缘手势门：Herdbeat 当前没有抽屉，直通渲染子树（两端一致）。
// 原生识别器（iOS edge-start pan / Android 父容器拦截）需要原生模块，待接入时替换本实现。
import type { DrawerEdgeHostProps } from "./drawerEdgeHostProps.ts";

export function DrawerEdgeHost({ children }: DrawerEdgeHostProps) {
  return children;
}
