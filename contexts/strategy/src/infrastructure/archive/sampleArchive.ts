import { archiveKeys, type ChunkSource } from "./chunkFormat";
import candlesBtc1m20261117 from "./sample/candles-BTC-1m-2026-11-17.json";
import candlesBtc4h202501 from "./sample/candles-BTC-4h-2025-01.json";
import candlesBtc4h202502 from "./sample/candles-BTC-4h-2025-02.json";
import candlesBtc4h202503 from "./sample/candles-BTC-4h-2025-03.json";
import fundingBtc202501 from "./sample/funding-BTC-2025-01.json";
import fundingBtc202502 from "./sample/funding-BTC-2025-02.json";
import fundingBtc202503 from "./sample/funding-BTC-2025-03.json";
import fundingBtc202611 from "./sample/funding-BTC-2026-11.json";
import marketBtc from "./sample/market-BTC.json";

// 样例行情（SIGLA-1869）：HL mainnet 真实数据，按行情归档格式分块，供回测链路与黄金回测测试。
// 取数：2026-11-01 经 HL `/info` 拉取 `candleSnapshot`（BTC 4h）、`fundingHistory`（BTC）、`meta`（szDecimals / maxLeverage；保证金分档 2026-11-01 补录，SIGLA-1874），
// 区间 2025-01-01 ~ 2025-04-01（UTC）。SIGLA-1871 起回测读真实归档（R2），本样例只留给测试（经 `@sigla/strategy/testing`）。

/** 样例分块（键 → 对象），测试可原样灌进 R2。 */
export const SAMPLE_CHUNKS: ReadonlyMap<string, unknown> = new Map<string, unknown>([
  [archiveKeys.market("BTC"), marketBtc],
  [archiveKeys.candles("BTC", "4h", "2025-01"), candlesBtc4h202501],
  [archiveKeys.candles("BTC", "4h", "2025-02"), candlesBtc4h202502],
  [archiveKeys.candles("BTC", "4h", "2025-03"), candlesBtc4h202503],
  [archiveKeys.funding("BTC", "2025-01"), fundingBtc202501],
  [archiveKeys.funding("BTC", "2025-02"), fundingBtc202502],
  [archiveKeys.funding("BTC", "2025-03"), fundingBtc202503],
]);

/** 样例的覆盖范围（`[from, to)`，ms）。 */
export const SAMPLE_ARCHIVE_RANGE = {
  coin: "BTC",
  interval: "4h",
  from: Date.UTC(2025, 0, 1),
  to: Date.UTC(2025, 3, 1),
} as const;

export const sampleChunkSource: ChunkSource = {
  get: (key) => Promise.resolve(SAMPLE_CHUNKS.get(key) ?? null),
  firstKey: (prefix) =>
    Promise.resolve([...SAMPLE_CHUNKS.keys()].sort().find((key) => key.startsWith(prefix)) ?? null),
};

/**
 * 1m 样例（SIG-206）：HL mainnet BTC 一整个 UTC 日（2026-11-17）的原生 1m，按连续 1m 归档的小时块（SIG-193）分块，外加同日的
 * 资金费（含 premium）。取数：2026-11-19 经 HL `/info` 拉 `candleSnapshot`（1m）与 `fundingHistory`。供 1m / 5m 回测与部署推进的
 * 测试；生产采集（SIG-218）上线前没有真实的 1m 归档。
 */
export const SAMPLE_MINUTE_RANGE = {
  coin: "BTC",
  from: Date.UTC(2026, 10, 17),
  to: Date.UTC(2026, 10, 18),
} as const;

/** 1m 样例分块（键 → 对象）。读 1m / 5m 还要 1m 的覆盖范围（`sampleMinuteCoverageChunks`）。 */
export const SAMPLE_MINUTE_CHUNKS: ReadonlyMap<string, unknown> = new Map<string, unknown>([
  [archiveKeys.market("BTC"), marketBtc],
  ...candlesBtc1m20261117.map(
    (chunk) => [archiveKeys.minuteHour("BTC", chunk.hour), chunk] as [string, unknown],
  ),
  [archiveKeys.funding("BTC", "2026-11"), fundingBtc202611],
]);

/**
 * 1m 样例的覆盖范围（键 → 对象）：1m 写进 R2 到 `through`（缺省整日，`minute-coverage.json`），资金费收录到 `fundingThrough`
 *（缺省同 `through`，`coverage.json`）之前。生产由采集按 1m 进度写（SIG-206）。
 */
export function sampleMinuteCoverageChunks(
  through: number = SAMPLE_MINUTE_RANGE.to,
  options: { readonly fundingThrough?: number } = {},
): ReadonlyMap<string, unknown> {
  const { coin, from } = SAMPLE_MINUTE_RANGE;
  return new Map<string, unknown>([
    [
      archiveKeys.coverage,
      {
        v: 1,
        updatedAt: through,
        markets: [{ coin, candles: {}, funding: { from, to: options.fundingThrough ?? through } }],
      },
    ],
    [
      archiveKeys.minuteCoverage,
      { v: 1, updatedAt: through, markets: [{ coin, from, to: through }] },
    ],
  ]);
}
