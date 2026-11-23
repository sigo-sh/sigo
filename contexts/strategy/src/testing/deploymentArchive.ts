import { TIMEFRAME_MS } from "../domain/value-objects/timeframe";
import { archiveKeys } from "../infrastructure/archive/chunkFormat";
import { SAMPLE_ARCHIVE_RANGE } from "../infrastructure/archive/sampleArchive";

// 模拟部署的测试摆设（SIGLA-1877）：在样例归档之上模拟「采集进度」（覆盖范围索引），外加停止时取价用的合成 15m。

/**
 * BTC 4h + 资金费的覆盖范围索引：K 线收录到 `through` 之前收盘的最后一根，资金费收录到 `fundingThrough`（缺省同
 * `through`）之前，起点缺省为样例归档的起点。模拟部署按它判断新收盘的 K 线、资金费到了没有。
 */
export function sampleCoverageIndex(
  through: number,
  options: { readonly fundingThrough?: number; readonly from?: number } = {},
): unknown {
  const from = options.from ?? SAMPLE_ARCHIVE_RANGE.from;
  return {
    v: 1,
    updatedAt: through,
    markets: [
      {
        coin: "BTC",
        candles: { "4h": { from, to: through - (through % TIMEFRAME_MS["4h"]) } },
        funding: { from, to: options.fundingThrough ?? through },
      },
    ],
  };
}

/** 合成 15m 的起点与首根收盘价：2025-03-01 00:00 起 192 根，收盘价从 84000 逐根 +1。 */
export const SYNTHETIC_15M = { from: Date.UTC(2025, 2, 1), firstClose: 84_000 } as const;

/** 合成的 BTC 15m 分块（键 → 对象）：模拟部署停止时按最近一根已收盘 15m 的收盘价平仓。 */
export function syntheticFifteenMinuteChunks(): ReadonlyMap<string, unknown> {
  const candles = Array.from({ length: 192 }, (_, index) => {
    const close = `${SYNTHETIC_15M.firstClose + index}.0`;
    return [SYNTHETIC_15M.from + index * TIMEFRAME_MS["15m"], close, close, close, close, "1"];
  });
  return new Map([
    [
      archiveKeys.candles("BTC", "15m", "2025-03"),
      { v: 1, coin: "BTC", interval: "15m", month: "2025-03", revision: 1, candles },
    ],
  ]);
}
