import { iosMetrics } from "../../platform/theme/shape.generated.ts";

// 最小命中区 44×44（HIG，ADR-0203 决策 5）。可点件视觉小于 44 时用 `hitSlop` 补足，不撑大视觉尺寸。
export const MIN_HIT_TARGET = iosMetrics["hit-target"];

/** 一条边长补到 44 时每侧要补的量（向上取整，宁多勿少）。 */
export function hitSlopFor(side: number): number {
  return Math.max(0, Math.ceil((MIN_HIT_TARGET - side) / 2));
}

/** 宽度已够、只差高度的可点件（胶囊按钮 / 下拉键）：上下补到 44。 */
export function verticalHitSlop(height: number): { top: number; bottom: number } {
  const slop = hitSlopFor(height);
  return { top: slop, bottom: slop };
}
