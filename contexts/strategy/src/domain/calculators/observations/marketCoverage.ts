// 回测报告里分钟行情观察点的数据起点（SIG-209 字段 `marketObservationCoverage`，两壳展示用）：每个被引用的币 × 数据源一行，标出起点
// 是否晚于回测起点——晚了（或还没有归档）的那段，相关观察点按缺失处理、条件不成立。

export interface MarketCoverageFacts {
  readonly coin: string;
  readonly source: "assetCtx" | "predictedFunding";
  readonly startedAt: number | null;
}

export interface MarketCoverageLine extends MarketCoverageFacts {
  /** 起点晚于回测起点，或还没有归档：这之前的部分按缺失处理。 */
  readonly partial: boolean;
}

/** 按币、再按数据源排好的行；`rangeFrom` 是回测实际用到的数据段起点。 */
export function marketCoverageLines(
  coverage: readonly MarketCoverageFacts[],
  rangeFrom: number,
): MarketCoverageLine[] {
  return [...coverage]
    .sort((a, b) => a.coin.localeCompare(b.coin) || a.source.localeCompare(b.source))
    .map((entry) => ({
      ...entry,
      partial: entry.startedAt === null || entry.startedAt > rangeFrom,
    }));
}
