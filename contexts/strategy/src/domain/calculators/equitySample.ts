// 权益曲线降采样（SIGLA-1876）：对话里回测卡的迷你线只要形状，不要每根 K 线一个点。按点位等距挑点、首尾必留；只挑点、
// 不改数值（权益仍是账本层的十进制串）。

/** 回测卡迷你线最多的点数。 */
export const EQUITY_SAMPLE_POINTS = 60;

export function sampleEquityCurve<Point>(
  curve: readonly Point[],
  maxPoints: number = EQUITY_SAMPLE_POINTS,
): Point[] {
  if (curve.length <= maxPoints) return [...curve];
  const step = (curve.length - 1) / (maxPoints - 1);
  return Array.from({ length: maxPoints }, (_, slot) => {
    const position = slot * step;
    // eslint-disable-next-line no-restricted-syntax -- 数组下标就近取整，不涉及金融量。
    const point = curve[Math.round(position)];
    if (point === undefined) throw new Error("equity sample index out of range");
    return point;
  });
}
