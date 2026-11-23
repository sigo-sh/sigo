// 底座 · 全局抽屉左边缘手势门（ADR-0286 §6 第 1 条）：vitest 走本文件——原样渲染子树，不接边缘手势。
// 两端原生实现见 `DrawerEdgeHost.native.tsx`（metro 按 `.native` 后缀取，iOS / Android 都走它）。
import type { DrawerEdgeHostProps } from "./drawerEdgeHostProps";

export function DrawerEdgeHost({ children }: DrawerEdgeHostProps) {
  return children;
}
