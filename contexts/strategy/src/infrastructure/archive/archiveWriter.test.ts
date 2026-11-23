import { describe, expect, it } from "vitest";

import type { ArchiveCandle } from "../../domain/value-objects/marketData";
import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import { createMemoryChunkBucket } from "../../testing/memoryChunkBucket";
import { createArchiveWriter } from "./archiveWriter";
import { createArchiveCoverageReader, createChunkedArchive } from "./chunkedArchive";
import { archiveKeys } from "./chunkFormat";

// 归档写入：只追加（已有的行不改、旧月份收齐后不再变）；更正生成新修订（新键），旧修订原样保留可复现。

const H1 = TIMEFRAME_MS["1h"];
const LAST_HOUR_OF_OCT = Date.UTC(2026, 9, 31, 23);

function bar(time: number, close: string): ArchiveCandle {
  return { time, open: "1", high: "9", low: "0.5", close, volume: "3" };
}

describe("只追加", () => {
  it("按月分块；重复或更早的行不收；块内已有的行一个字不改", async () => {
    const bucket = createMemoryChunkBucket();
    const writer = createArchiveWriter(bucket);
    const rows = [
      bar(LAST_HOUR_OF_OCT - H1, "1"),
      bar(LAST_HOUR_OF_OCT, "2"),
      bar(LAST_HOUR_OF_OCT + H1, "3"),
    ];
    expect(await writer.appendCandles("BTC", "1h", rows)).toBe(3);
    expect(bucket.keys()).toEqual(["candles/BTC/1h/2026-10.json", "candles/BTC/1h/2026-11.json"]);
    const october = await bucket.get("candles/BTC/1h/2026-10.json");

    // 重放同一批（含被「改过」的旧行）+ 一根新的：只有新的那根进来。
    const replay = [
      bar(LAST_HOUR_OF_OCT, "999"),
      bar(LAST_HOUR_OF_OCT + H1, "3"),
      bar(LAST_HOUR_OF_OCT + 2 * H1, "4"),
    ];
    expect(await writer.appendCandles("BTC", "1h", replay)).toBe(1);
    expect(await bucket.get("candles/BTC/1h/2026-10.json")).toEqual(october);

    const archive = createChunkedArchive(bucket);
    const slice = await archive.candles(
      "BTC",
      "1h",
      LAST_HOUR_OF_OCT - H1,
      LAST_HOUR_OF_OCT + 3 * H1,
    );
    expect(slice.rows.map((row) => row.close)).toEqual(["1", "2", "3", "4"]);
    expect(slice.revision).toBe(1);
  });

  it("资金费同样按月追加", async () => {
    const bucket = createMemoryChunkBucket();
    const writer = createArchiveWriter(bucket);
    await writer.appendFunding("BTC", [
      { time: LAST_HOUR_OF_OCT + 7, rate: "0.0000125" },
      { time: LAST_HOUR_OF_OCT + H1 + 5, rate: "-0.00002" },
    ]);
    expect(await writer.appendFunding("BTC", [{ time: LAST_HOUR_OF_OCT + 7, rate: "1" }])).toBe(0);
    const slice = await createChunkedArchive(bucket).funding(
      "BTC",
      LAST_HOUR_OF_OCT,
      LAST_HOUR_OF_OCT + 2 * H1,
    );
    expect(slice).toEqual({
      rows: [
        { time: LAST_HOUR_OF_OCT + 7, rate: "0.0000125" },
        { time: LAST_HOUR_OF_OCT + H1 + 5, rate: "-0.00002" },
      ],
      revision: 1,
    });
  });
});

describe("更正与数据修订号", () => {
  it("更正把涉及的块另存为新修订；最新视点读新值，按旧修订号读到原样的旧值；之后的追加写到新修订上", async () => {
    const bucket = createMemoryChunkBucket();
    const writer = createArchiveWriter(bucket);
    const t = LAST_HOUR_OF_OCT - 3 * H1;
    await writer.appendCandles("BTC", "1h", [bar(t, "1"), bar(t + H1, "2")]);
    await writer.appendCandles("ETH", "1h", [bar(t, "7")]);

    const revision = await writer.correctCandles("BTC", "1h", [bar(t + H1, "2.5")]);
    expect(revision).toBe(2);
    expect(bucket.keys()).toContain("candles/BTC/1h/2026-10.r2.json");
    expect(await bucket.get("revisions.json")).toEqual({
      v: 1,
      current: 2,
      chunks: { "candles/BTC/1h/2026-10.json": [2] },
    });

    const archive = createChunkedArchive(bucket);
    const latest = await archive.candles("BTC", "1h", t, t + 3 * H1);
    expect(latest.rows.map((row) => row.close)).toEqual(["1", "2.5"]);
    expect(latest.revision).toBe(2);
    const asOfOne = await archive.candles("BTC", "1h", t, t + 3 * H1, { asOfRevision: 1 });
    expect(asOfOne.rows.map((row) => row.close)).toEqual(["1", "2"]);
    expect(asOfOne.revision).toBe(1);
    // 没被更正的块不受影响。
    expect((await archive.candles("ETH", "1h", t, t + 3 * H1)).revision).toBe(1);

    // 更正后的追加写到新修订上；修订 1 那份原样停在更正时刻。
    expect(await writer.appendCandles("BTC", "1h", [bar(t + 2 * H1, "3")])).toBe(1);
    expect(
      (await archive.candles("BTC", "1h", t, t + 3 * H1)).rows.map((row) => row.close),
    ).toEqual(["1", "2.5", "3"]);
    expect(
      (await archive.candles("BTC", "1h", t, t + 3 * H1, { asOfRevision: 1 })).rows,
    ).toHaveLength(2);
  });

  it("市场参数：首次写修订 1；没变不写；变了生成新修订，旧回测按旧修订号仍读到旧参数", async () => {
    const bucket = createMemoryChunkBucket();
    const writer = createArchiveWriter(bucket);
    const btc = {
      coin: "BTC",
      szDecimals: 5,
      maxLeverage: 40,
      marginTiers: [
        { lowerBound: "0", maxLeverage: 40 },
        { lowerBound: "150000000", maxLeverage: 20 },
      ],
    };
    expect(await writer.putMarket(btc)).toBe("created");
    expect(await writer.putMarket(btc)).toBe("unchanged");
    const lowered = {
      ...btc,
      marginTiers: [
        { lowerBound: "0", maxLeverage: 40 },
        { lowerBound: "100000000", maxLeverage: 20 },
      ],
    };
    expect(await writer.putMarket(lowered)).toBe("revised");
    const archive = createChunkedArchive(bucket);
    expect(await archive.market("BTC")).toEqual({ value: lowered, revision: 2 });
    expect(await archive.market("BTC", { asOfRevision: 1 })).toEqual({ value: btc, revision: 1 });
  });

  it("SIGLA-1874 之前写下、没有分档的市场参数：读成单档；采集端再写时补一个带分档的新修订", async () => {
    const bucket = createMemoryChunkBucket();
    await bucket.put(archiveKeys.market("BTC"), {
      v: 1,
      coin: "BTC",
      szDecimals: 5,
      maxLeverage: 40,
      revision: 1,
    });
    const archive = createChunkedArchive(bucket);
    const legacy = { coin: "BTC", szDecimals: 5, maxLeverage: 40 };
    expect(await archive.market("BTC")).toEqual({
      value: { ...legacy, marginTiers: [{ lowerBound: "0", maxLeverage: 40 }] },
      revision: 1,
    });
    const tiered = {
      ...legacy,
      marginTiers: [
        { lowerBound: "0", maxLeverage: 40 },
        { lowerBound: "150000000", maxLeverage: 20 },
      ],
    };
    expect(await createArchiveWriter(bucket).putMarket(tiered)).toBe("revised");
    expect(await archive.market("BTC")).toEqual({ value: tiered, revision: 2 });
  });

  it("清单登记了修订、对象却不在：读端报错，不静默读到别的版本", async () => {
    const bucket = createMemoryChunkBucket();
    bucket.overwrite("revisions.json", { v: 1, current: 2, chunks: { "markets/BTC.json": [2] } });
    await expect(createChunkedArchive(bucket).market("BTC")).rejects.toThrow(/malformed/);
  });
});

describe("覆盖范围索引", () => {
  it("写一份、按币读；没有的币为 null", async () => {
    const bucket = createMemoryChunkBucket();
    const coverage = {
      coin: "BTC",
      candles: { "4h": { from: 1, to: 2 } },
      funding: null,
    };
    await createArchiveWriter(bucket).writeCoverage([coverage], 123);
    const reader = createArchiveCoverageReader(bucket);
    expect(await reader.market("BTC")).toEqual(coverage);
    expect(await reader.market("ETH")).toBeNull();
  });
});
