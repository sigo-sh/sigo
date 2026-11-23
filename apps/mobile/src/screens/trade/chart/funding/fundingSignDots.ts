// FundingRateChart 正负标记点几何（SIGLA-636）—— React-free 纯函数，与 SVG 渲染解耦、可单测。
// 逐点 <Circle> 在 range="1h" 时是 168 个原生 shadow node；这里把每点压成一段 `m …a` 圆弧子路径，
// 按正负分成两条 `d` 字符串，渲染侧只挂常数个 <Path>（ADR-0120 §Consequences 点名的第一修法）。
// 坐标沿用 fundingChartGeometry 的布局 px（非金融值，不涉 BigNumber）。

import type { CurvePoint } from "../../../../ui";

export interface FundingSignDot extends CurvePoint {
  /** 该点费率是否为负（决定落进哪一桶、用哪个颜色）。 */
  readonly isNegative: boolean;
}

export interface FundingSignDotPaths {
  readonly positive: string;
  readonly negative: string;
}

const DEFAULT_RADIUS = 2;

/**
 * 单点的整圆子路径：先 `M` 落到圆心，再 `m` 挪到最左点，两段半圆弧闭合。
 * 全程相对位移 ⇒ 只有半径参与算术，圆心坐标原样写进 `d`，不引入二次舍入。
 * 两段弧的 sweep 都是 0（同一绕向），故相邻点重叠时 nonzero 填充规则仍填满，
 * 🔒 不能给 <Path> 传 fillRule="evenodd"，否则重叠处会被镂空。
 */
function dotSubPath(dot: CurvePoint, radius: number): string {
  const diameter = radius * 2;
  return (
    `M ${dot.x} ${dot.y} m ${-radius} 0 ` +
    `a ${radius} ${radius} 0 1 0 ${diameter} 0 ` +
    `a ${radius} ${radius} 0 1 0 ${-diameter} 0 Z`
  );
}

/** 把逐点标记按正负分桶拼成两条 SVG path；空桶回空串，调用方据此不渲染该节点。 */
export function fundingSignDotPaths(
  dots: readonly FundingSignDot[],
  radius = DEFAULT_RADIUS,
): FundingSignDotPaths {
  const positive: string[] = [];
  const negative: string[] = [];

  for (const dot of dots) {
    (dot.isNegative ? negative : positive).push(dotSubPath(dot, radius));
  }

  return { positive: positive.join(" "), negative: negative.join(" ") };
}
