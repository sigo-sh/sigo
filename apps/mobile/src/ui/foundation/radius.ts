// 圆角三类（ADR-0203 决策 5，对齐 iOS 27）：
// - fixed：容器与文本输入外壳取 `RAD` 具名档（源 `packages/design-tokens` 的 RADIUS，生成产物）；
// - capsule：固定高度的控件（按钮 / pill / 分段 / 搜索框 / 下拉按钮）一律 h/2，`capsule(h)` / `capsuleShape(h)`；
// - concentric：嵌在外框里的块与外框同心，`concentric(outer, inset)`。
// 公式与 design-tokens 的 `capsuleRadius` / `concentricRadius` 同义（壳不 import token 包，ADR-0184）。
import { fixedRadius } from "../../platform/theme/shape.generated.ts";

export const RAD = fixedRadius;

export function capsule(height: number): number {
  return height / 2;
}

export function concentric(outer: number, inset: number): number {
  return Math.max(0, outer - inset);
}

// 固定高度胶囊控件的形状——高度与圆角同源出口：调用点只给高度，圆角跟着 h/2。
export function capsuleShape(height: number): { height: number; borderRadius: number } {
  return { height, borderRadius: capsule(height) };
}
