import { describe, expect, it } from "vitest";

import { createChunkedArchive } from "./chunkedArchive";
import { ArchiveFormatError, monthsBetween } from "./chunkFormat";
import { SAMPLE_ARCHIVE_RANGE, sampleChunkSource } from "./sampleArchive";

describe("行情归档（按 币种 / 周期 / 月 分块）", () => {
  it("[from, to) 覆盖的 UTC 月份，跨年", () => {
    expect(monthsBetween(Date.UTC(2024, 10, 15), Date.UTC(2025, 1, 1))).toEqual([
      "2024-11",
      "2024-12",
      "2025-01",
    ]);
    expect(monthsBetween(Date.UTC(2025, 0, 1), Date.UTC(2025, 0, 1))).toEqual([]);
  });

  it("跨月读取并按 [from, to) 截取，带回数据修订号", async () => {
    const archive = createChunkedArchive(sampleChunkSource);
    const from = Date.UTC(2025, 0, 31, 16);
    const to = Date.UTC(2025, 1, 1, 8);
    const slice = await archive.candles("BTC", "4h", from, to);
    expect(slice.rows.map((row) => new Date(row.time).toISOString())).toEqual([
      "2025-01-31T16:00:00.000Z",
      "2025-01-31T20:00:00.000Z",
      "2025-02-01T00:00:00.000Z",
      "2025-02-01T04:00:00.000Z",
    ]);
    expect(slice.revision).toBe(1);
  });

  it("样例覆盖 2025 Q1 全部 4h K 线、逐小时资金费与 BTC 市场参数", async () => {
    const archive = createChunkedArchive(sampleChunkSource);
    const { from, to } = SAMPLE_ARCHIVE_RANGE;
    expect((await archive.candles("BTC", "4h", from, to)).rows).toHaveLength(540);
    expect((await archive.funding("BTC", from, to)).rows).toHaveLength(2160);
    expect(await archive.market("BTC")).toEqual({
      value: {
        coin: "BTC",
        szDecimals: 5,
        maxLeverage: 40,
        marginTiers: [
          { lowerBound: "0", maxLeverage: 40 },
          { lowerBound: "150000000", maxLeverage: 20 },
        ],
      },
      revision: 1,
    });
  });

  it("没有的分块跳过（修订号为 null）；没有的市场为 null", async () => {
    const archive = createChunkedArchive(sampleChunkSource);
    const slice = await archive.candles("ETH", "1h", Date.UTC(2025, 0, 1), Date.UTC(2025, 1, 1));
    expect(slice).toEqual({ rows: [], revision: null });
    expect(await archive.market("ETH")).toBeNull();
  });

  it("分块形状不对：抛 ArchiveFormatError，不静默吞掉", async () => {
    const archive = createChunkedArchive({
      get: () => Promise.resolve({ v: 1, coin: "BTC", interval: "4h", month: "2025-01" }),
      firstKey: () => Promise.resolve(null),
    });
    await expect(
      archive.candles("BTC", "4h", Date.UTC(2025, 0, 1), Date.UTC(2025, 0, 2)),
    ).rejects.toBeInstanceOf(ArchiveFormatError);
  });
});
