import { describe, expect, it } from "vitest";

import { findBacktestableRange } from "../../application/archive/ranges";
import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import { createMemoryChunkBucket } from "../../testing/memoryChunkBucket";
import { createArchiveWriter } from "./archiveWriter";
import { createArchiveCoverageReader, createChunkedArchive } from "./chunkedArchive";
import { archiveKeys, CoverageIndexSchema } from "./chunkFormat";
import {
  SAMPLE_MINUTE_CHUNKS,
  SAMPLE_MINUTE_RANGE,
  sampleMinuteCoverageChunks,
} from "./sampleArchive";

// 判断周期 1m / 5m 读连续 1m 归档（SIG-206）：小时块按修订号钉住，按覆盖范围索引里的 1m 区间截取，5m 由齐全的 1m 聚合。

const { from: DAY, to: DAY_END } = SAMPLE_MINUTE_RANGE;
const HOUR = TIMEFRAME_MS["1h"];

function archiveWith(coverage: ReadonlyMap<string, unknown> | undefined) {
  const bucket = createMemoryChunkBucket(SAMPLE_MINUTE_CHUNKS);
  for (const [key, value] of coverage ?? []) bucket.overwrite(key, value);
  return { bucket, archive: createChunkedArchive(bucket) };
}

describe("1m / 5m 从连续 1m 归档读", () => {
  it("1m 跨小时块读取并按 [from, to) 截取，带回修订号", async () => {
    const { archive } = archiveWith(sampleMinuteCoverageChunks());
    const slice = await archive.candles("BTC", "1m", DAY + HOUR - 2 * 60_000, DAY + HOUR + 60_000);
    expect(slice.rows.map((row) => row.time)).toEqual([
      DAY + HOUR - 120_000,
      DAY + HOUR - 60_000,
      DAY + HOUR,
    ]);
    expect(slice.rows[0]).toMatchObject({ open: expect.any(String), n: expect.any(Number) });
    expect(slice.revision).toBe(1);
  });

  it("整日：1440 根 1m、288 根 5m", async () => {
    const { archive } = archiveWith(sampleMinuteCoverageChunks());
    expect((await archive.candles("BTC", "1m", DAY, DAY_END)).rows).toHaveLength(1440);
    const fives = await archive.candles("BTC", "5m", DAY, DAY_END);
    expect(fives.rows).toHaveLength(288);
    expect(fives.revision).toBe(1);
  });

  it("按覆盖范围索引的 1m 区间截：没收录的那段不读、末尾不齐的 5m 桶不出", async () => {
    const through = DAY + 2 * HOUR + 7 * 60_000;
    const { archive } = archiveWith(sampleMinuteCoverageChunks(through));
    expect((await archive.candles("BTC", "1m", DAY, DAY_END)).rows.at(-1)?.time).toBe(
      through - 60_000,
    );
    expect((await archive.candles("BTC", "5m", DAY, DAY_END)).rows.at(-1)?.time).toBe(
      DAY + 2 * HOUR,
    );
  });

  it("索引里没有该币的 1m → 没有数据（不逐小时去探）", async () => {
    const { archive, bucket } = archiveWith(undefined);
    const reads: string[] = [];
    const counting = createChunkedArchive({
      ...bucket,
      get: (key) => {
        reads.push(key);
        return bucket.get(key);
      },
    });
    expect(await archive.candles("BTC", "1m", DAY, DAY_END)).toEqual({ rows: [], revision: null });
    expect(await counting.candles("BTC", "5m", DAY, DAY_END)).toEqual({ rows: [], revision: null });
    expect(reads).toEqual([archiveKeys.minuteCoverage]);
  });

  it("覆盖范围的写法：coverage.json 格式不变（旧版本读得懂），1m 另存 minute-coverage.json，读端合起来", async () => {
    const bucket = createMemoryChunkBucket();
    const minute = { from: DAY, to: DAY + HOUR };
    await createArchiveWriter(bucket).writeCoverage(
      [{ coin: "BTC", candles: { "4h": { from: 0, to: DAY }, "1m": minute }, funding: null }],
      DAY,
    );
    const legacy = CoverageIndexSchema.parse(await bucket.get(archiveKeys.coverage));
    expect(legacy.markets).toEqual([
      { coin: "BTC", candles: { "4h": { from: 0, to: DAY } }, funding: null },
    ]);
    expect(await bucket.get(archiveKeys.minuteCoverage)).toEqual({
      v: 1,
      updatedAt: DAY,
      markets: [{ coin: "BTC", ...minute }],
    });
    expect(await createArchiveCoverageReader(bucket).market("BTC")).toEqual({
      coin: "BTC",
      candles: { "4h": { from: 0, to: DAY }, "1m": minute },
      funding: null,
    });
  });

  it("可回测区间：1m 取索引，5m 由 1m 对齐到整桶", async () => {
    const { bucket } = archiveWith(sampleMinuteCoverageChunks(DAY + HOUR + 3 * 60_000));
    const reader = createArchiveCoverageReader(bucket);
    expect(await findBacktestableRange(reader, "BTC", "1m")).toMatchObject({
      from: DAY,
      to: DAY + HOUR + 3 * 60_000,
    });
    expect(await findBacktestableRange(reader, "BTC", "5m")).toMatchObject({
      from: DAY,
      to: DAY + HOUR,
    });
    expect(await findBacktestableRange(reader, "BTC", "15m")).toBeNull();
  });
});
