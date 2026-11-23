import { describe, expect, it } from "vitest";

import { TIMEFRAME_MS } from "../../domain/value-objects/timeframe";
import { RECORDED_HL_END, recordedCandles, recordedFunding } from "../../testing/fakeHyperliquid";
import { createCollectorHarness } from "./__fixtures__/collectorHarness";
import { scheduleArchiveEnrichment } from "./enrichArchive";

const M15 = TIMEFRAME_MS["15m"];
const H1 = TIMEFRAME_MS["1h"];
const DAY = TIMEFRAME_MS["1d"];
const OCT_31 = Date.UTC(2026, 9, 31);

describe("历史分块补字段（SIG-194）", () => {
  it("停采几个月的币也能补原生窗口内的 n，长周期优先沿用完整 15m 的笔数", async () => {
    const harness = createCollectorHarness({
      start: RECORDED_HL_END + 120 * DAY,
      fake: { candleLimit: 4, listed: [] },
    });
    const from = RECORDED_HL_END - 2 * H1;
    const to = RECORDED_HL_END;
    const inputs = [
      { interval: "15m", rows: recordedCandles("BTC", "15m").slice(-8) },
      { interval: "1h", rows: recordedCandles("BTC", "1h").slice(-2) },
    ] as const;
    for (const { interval, rows } of inputs) {
      const candles = rows.map(({ time, open, high, low, close, volume }) => [
        time,
        open,
        high,
        low,
        close,
        volume,
      ]);
      await harness.bucket.put(`candles/BTC/${interval}/2026-11.json`, {
        v: 1,
        coin: "BTC",
        interval,
        month: "2026-11",
        revision: 1,
        candles,
      });
      harness.state.saveSeries(
        "BTC",
        { kind: "candles", interval },
        {
          first: from,
          last: to - TIMEFRAME_MS[interval],
          continuousSince: from,
        },
        harness.now,
      );
    }
    const before = await harness.archive.candles("BTC", "15m", from, to);
    const oldChunk = await harness.bucket.get("candles/BTC/15m/2026-11.json");
    scheduleArchiveEnrichment(harness.state);
    await harness.drain();

    expect(await harness.archive.candles("BTC", "15m", from, to, { asOfRevision: 1 })).toEqual(
      before,
    );
    expect(await harness.bucket.get("candles/BTC/15m/2026-11.json")).toEqual(oldChunk);
    const base = await harness.archive.candles("BTC", "15m", from, to);
    expect(base.revision).toBe(2);
    expect(await harness.bucket.get("candles/BTC/15m/2026-11.r2.json")).toMatchObject({
      revision: 2,
      candles: expect.arrayContaining([
        [to - H1, "77639.0", "77682.0", "77638.0", "77661.0", "8.03245", 933],
      ]),
    });
    expect(base.rows.map((row) => row.n)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      933,
      1601,
      1560,
      2940,
    ]);
    const hours = await harness.archive.candles("BTC", "1h", from, to);
    expect(hours.revision).toBe(3);
    expect(hours.rows.map((row) => row.n)).toEqual([4415, 7034]);
    expect(harness.state.recentEvents(10)).toEqual([]);
  });

  it("逐页补 premium，复用采集权重账，失败重试从已保存的进度继续", async () => {
    const harness = createCollectorHarness({
      start: RECORDED_HL_END,
      fake: { fundingPageSize: 2 },
      weightPerMinute: 45,
    });
    const source = recordedFunding("BTC").slice(0, 5);
    const from = source[0]!.time;
    const through = source.at(-1)!.time;
    const oldChunk = {
      v: 1,
      coin: "BTC",
      month: "2026-10",
      revision: 1,
      rates: source.map(({ time }) => [time, "0.25"]),
    };
    const key = "funding/BTC/2026-10.json";
    await harness.bucket.put(key, oldChunk);
    harness.state.saveSeries(
      "BTC",
      { kind: "funding" },
      {
        first: from,
        last: through,
        continuousSince: from,
      },
      harness.now,
    );
    scheduleArchiveEnrichment(harness.state);
    const start = harness.now;

    expect((await harness.drainOnce()).processed).toBe(1);
    expect(harness.state.spendsSince(start - 1)).toEqual([
      { at: start, weight: 20, source: "collection" },
    ]);
    expect((await harness.drainOnce()).processed).toBe(0);
    expect(
      (await harness.archive.funding("BTC", from, through + 1)).rows.map((row) => row.premium),
    ).toEqual(["-0.000303809", "-0.0003612183", undefined, undefined, undefined]);
    harness.fake.failNext(500);
    await harness.drain(start + 5 * 60_000);

    expect(harness.fake.requests.filter(({ type }) => type === "fundingHistory")).toHaveLength(4);
    expect(harness.state.recentEvents(10)[0]).toMatchObject({
      kind: "collect_failed",
      detail: { status: 500 },
    });
    expect(await harness.bucket.get(key)).toEqual(oldChunk);
    expect(await harness.bucket.get("funding/BTC/2026-10.r4.json")).toMatchObject({
      revision: 4,
      rates: source.map(({ time, premium }) => [time, "0.25", premium]),
    });
    expect(await harness.archive.funding("BTC", from, through + 1, { asOfRevision: 1 })).toEqual({
      revision: 1,
      rows: source.map(({ time }) => ({ time, rate: "0.25" })),
    });
    expect(await harness.archive.funding("BTC", from, through + 1)).toEqual({
      revision: 4,
      rows: source.map((row) => ({ ...row, rate: "0.25" })),
    });
  });

  it("刚收盘等待结算时，已到期的回补给即将开始的 15m 采集让路", async () => {
    const harness = createCollectorHarness({ start: OCT_31, fake: { listed: ["BTC"] } });
    await harness.runTicks(OCT_31, OCT_31);
    scheduleArchiveEnrichment(harness.state);
    harness.fake.requests.length = 0;
    const close = OCT_31 + M15;
    await harness.tick(close);

    expect(await harness.drainOnce()).toEqual({ processed: 0, nextWakeAt: close + 5_000 });
    expect(harness.fake.requests).toEqual([]);
    harness.at(close + 5_000);
    await harness.drainOnce();
    expect((await harness.archive.candles("BTC", "15m", OCT_31, close)).rows).toEqual([
      recordedCandles("BTC", "15m").find(({ time }) => time === OCT_31),
    ]);
  });
});
