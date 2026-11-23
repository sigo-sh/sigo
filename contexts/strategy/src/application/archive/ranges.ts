import { backtestableRange, type BacktestableRange } from "../../domain/archive/coverage";
import type { Timeframe } from "../../domain/value-objects/timeframe";
import type { ArchiveCoverageReader } from "./ports";

// 可回测区间（SIGLA-1871）：按币种、周期查归档覆盖范围。staging 与生产读同一份索引（生产采集写）。

/** 归档里没有这个币或这个周期 → null。 */
export async function findBacktestableRange(
  reader: ArchiveCoverageReader,
  coin: string,
  interval: Timeframe,
): Promise<BacktestableRange | null> {
  return backtestableRange(await reader.market(coin), interval);
}
