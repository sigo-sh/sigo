// 延迟样本的分布统计：最近秩百分位，样本按毫秒计。

export type LatencySummary = {
  n: number;
  min: number;
  max: number;
  mean: number;
  p50: number;
  p95: number;
  p99: number;
};

// 最近秩法：第 ceil(q·n) 个（1 起）有序样本，不插值，结果总是一个真实样本。
function nearestRank(sorted: readonly number[], q: number): number {
  const rank = Math.max(1, Math.ceil(q * sorted.length));
  const value = sorted[rank - 1];
  if (value === undefined) throw new Error("百分位越界");
  return value;
}

export function summarizeLatencies(latencies: readonly number[]): LatencySummary {
  if (latencies.length === 0) throw new Error("没有样本，无法统计");
  const sorted = latencies.toSorted((a, b) => a - b);
  const total = sorted.reduce((sum, value) => sum + value, 0);
  return {
    n: sorted.length,
    min: nearestRank(sorted, 0),
    max: nearestRank(sorted, 1),
    mean: total / sorted.length,
    p50: nearestRank(sorted, 0.5),
    p95: nearestRank(sorted, 0.95),
    p99: nearestRank(sorted, 0.99),
  };
}
