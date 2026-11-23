import { describe, expect, it, vi } from "vitest";

import { reconcileCandles } from "../../domain/archive/reconciliation";
import { weightShares } from "../../domain/archive/throttle";
import { DEFAULT_ALERT_CONFIG, evaluateStrategyAlerts } from "../../domain/monitoring/alerts";
import type { ArchiveCandle } from "../../domain/value-objects/marketData";
import { TIMEFRAME_MS, type ArchivedTimeframe } from "../../domain/value-objects/timeframe";
import { createArchiveCoverageReader } from "../../infrastructure/archive/chunkedArchive";
import { CandleChunkSchema } from "../../infrastructure/archive/chunkFormat";
import { createMinuteArchive } from "../../infrastructure/archive/minuteArchive";
import { RECORDED_HL_END, recordedCandles, recordedFunding } from "../../testing/fakeHyperliquid";
import { createCollectorHarness } from "./__fixtures__/collectorHarness";
import { collectionHealth } from "./health";
import { minuteArchiveCoverage } from "./minuteCollector";
import { runPredictedFundingTick } from "./predictedFunding";

// 行情归档采集（SIGLA-1871）：Cron 排任务 → 采集 DO 按 HL 权重分摊跑。HL 一律是预录替身（mainnet BTC / XTEN，
// 2026-10-29 ~ 2026-11-01 02:00），时钟手拨，测试不打真网。

const M15 = TIMEFRAME_MS["15m"];
const H1 = TIMEFRAME_MS["1h"];
const DAY = TIMEFRAME_MS["1d"];
const OCT_30 = Date.UTC(2026, 9, 30);
const OCT_31 = Date.UTC(2026, 9, 31);
const M1 = 60_000;

describe("1m 连续归档", () => {
  it("回补已收盘的分钟，按 UTC 小时封存修订 1，并保留旧日块", async () => {
    const harness = createCollectorHarness({ start: OCT_31 + H1 + 5_000 });
    harness.setMinuteMarkets(["BTC"]);
    const legacyKey = "candles/BTC/1m/2026-10-31.json";
    await harness.bucket.put(legacyKey, { v: 1, day: "2026-10-31", candles: [] });
    await harness.minuteTick();
    const key = "candles/BTC/1m/2026-10-31/00.json";
    const archive = createMinuteArchive(harness.bucket);
    const result = await archive.candles("BTC", OCT_31, OCT_31 + H1);
    expect(result.revision).toBe(1);
    expect(result.rows.map(({ time }) => time)).toEqual(
      Array.from({ length: 60 }, (_, index) => OCT_31 + index * M1),
    );
    expect(await harness.bucket.get(key)).toMatchObject({
      interval: "1m",
      hour: OCT_31,
      revision: 1,
    });
    expect(result.rows[0]).toMatchObject({ time: OCT_31, n: 1 });
    expect(await harness.bucket.get(key)).toMatchObject({
      candles: Array.from({ length: 60 }, (_, index) => [
        OCT_31 + index * M1,
        "85000",
        "85000",
        "85000",
        "85000",
        "1",
        1,
      ]),
    });
    expect(await harness.bucket.get(legacyKey)).toEqual({ v: 1, day: "2026-10-31", candles: [] });

    await harness.bucket.put("candles/BTC/1m/2026-10-31/00.r2.json", {
      v: 1,
      coin: "BTC",
      interval: "1m",
      hour: OCT_31,
      revision: 2,
      candles: [[OCT_31, "85000", "85000", "85000", "85000", "1", 2]],
    });
    await harness.bucket.put("revisions.json", { v: 1, current: 2, chunks: { [key]: [2] } });
    expect(await archive.candles("BTC", OCT_31, OCT_31 + H1, { asOfRevision: 1 })).toEqual(result);
    expect(await archive.candles("BTC", OCT_31, OCT_31 + M1)).toMatchObject({
      revision: 2,
      rows: [{ time: OCT_31, n: 2 }],
    });
  });

  it("已写进归档的 1m 范围随覆盖范围索引写出（SIG-206：1m / 5m 回测按它截取）", async () => {
    const harness = createCollectorHarness({
      start: OCT_31,
      fake: { listed: ["BTC"], candleLimit: 120 },
    });
    await harness.runTicks(OCT_31, OCT_31 + H1);
    const through = OCT_31 + H1 + M15;
    harness.at(through + 5_000);
    await harness.minuteTick();
    await harness.runTicks(through, through);
    const index = (await harness.bucket.get("coverage.json")) as {
      markets: { coin: string; candles: Record<string, unknown> }[];
    };
    // coverage.json 的格式不变（旧版本照常读），1m 另存一份
    expect(Object.keys(index.markets[0]?.candles ?? {})).not.toContain("1m");
    // 回补 120 根到 01:14；01:00 那一小时还没封存，只算到整点。
    expect(await harness.bucket.get("minute-coverage.json")).toMatchObject({
      markets: [{ coin: "BTC", from: through - 120 * M1, to: OCT_31 + H1 }],
    });
  });

  it("1m 归档范围止于最早一个还没写进 R2 的小时（回补先写新的小时）", () => {
    const cursor = { first: OCT_31 - 45 * M1, last: OCT_31 + H1 + 14 * M1, continuousSince: 0 };
    expect(minuteArchiveCoverage([{ coin: "BTC", cursor, unpublishedFrom: null }])).toEqual([
      { coin: "BTC", range: { from: OCT_31 - 45 * M1, to: OCT_31 + H1 } },
    ]);
    expect(
      minuteArchiveCoverage([{ coin: "BTC", cursor, unpublishedFrom: OCT_31 + 30 * M1 }]),
    ).toEqual([{ coin: "BTC", range: { from: OCT_31 - 45 * M1, to: OCT_31 } }]);
    expect(
      minuteArchiveCoverage([{ coin: "BTC", cursor, unpublishedFrom: OCT_31 - 45 * M1 }]),
    ).toEqual([]);
  });

  it("取 WS 的收盘值并平推两笔成交之间的空根，静默超过两根再查 REST", async () => {
    const since = OCT_31 + 57 * M1;
    const harness = createCollectorHarness({ start: since + 5_000 });
    harness.setMinuteMarkets(["BTC"]);
    await harness.minuteTick();
    const row = (time: number, close: string, n: number): ArchiveCandle => ({
      time,
      open: close,
      high: close,
      low: close,
      close,
      volume: "1",
      n,
    });
    const bars = new Map([
      [since, row(since, "85001", 7)],
      [since + 2 * M1, row(since + 2 * M1, "85003", 9)],
    ]);
    harness.minuteStream = { bars: () => ({ liveSince: since, bars }) };
    harness.at(OCT_31 + H1 + 4_999);
    await harness.minuteTick();
    expect(await harness.bucket.get("candles/BTC/1m/2026-10-31/00.json")).toBeNull();
    harness.at(OCT_31 + H1 + 5_000);
    await harness.minuteTick();
    const archive = createMinuteArchive(harness.bucket);
    expect((await archive.candles("BTC", since, OCT_31 + H1)).rows).toEqual([
      row(since, "85001", 7),
      { ...row(since + M1, "85001", 0), volume: "0.0" },
      row(since + 2 * M1, "85003", 9),
    ]);
    harness.at(OCT_31 + H1 + 2 * M1 + 5_000);
    await harness.minuteTick();
    expect(harness.fake.requests).toHaveLength(1);
    harness.at(OCT_31 + H1 + 3 * M1 + 5_000);
    await harness.minuteTick();
    expect(harness.fake.requests).toEqual([
      { coin: "BTC", type: "candleSnapshot", interval: "1m" },
      { coin: "BTC", type: "candleSnapshot", interval: "1m" },
    ]);
    expect(harness.state.spendsSince(harness.now - M1)).toEqual([
      { at: harness.now, source: "minuteArchive", weight: 20 },
    ]);
  });

  it("为盘中和 15m 保留权重，回补跨币分摊，并记录超出 HL 窗口的缺口", async () => {
    const start = OCT_31 + H1 + 5_000;
    const harness = createCollectorHarness({ start, fake: { candleLimit: 8 } });
    harness.setMinuteMarkets(["BTC", "ETH"]);
    await harness.tick(start);
    harness.state.recordSpend({ at: start, weight: 180, source: "account" });
    await harness.minuteTick();
    expect(harness.fake.requests).toEqual([]);

    harness.at(start + M1);
    await harness.minuteTick();
    expect(harness.fake.requests.map(({ coin }) => coin)).toEqual(["BTC"]);
    expect(harness.state.spendsSince(start)).toEqual([
      { at: start + M1, weight: 103, source: "minuteArchive" },
    ]);
    harness.at(start + 2 * M1);
    await harness.minuteTick();
    expect(harness.fake.requests.map(({ coin }) => coin)).toEqual(["BTC", "ETH"]);

    harness.at(start + 2 * H1);
    await harness.minuteTick();
    expect(harness.state.recentEvents(2)).toContainEqual({
      at: start + 2 * H1,
      kind: "gap_unrecoverable",
      coin: "BTC",
      interval: "1m",
      detail: { from: OCT_31 + H1 + M1, to: OCT_31 + 3 * H1 - 8 * M1 },
    });
  });

  it("R2 写入后丢回执，重试确认原对象且不再 PUT", async () => {
    const harness = createCollectorHarness({
      start: OCT_31 + H1 + 5_000,
      fake: { candleLimit: 60 },
    });
    harness.setMinuteMarkets(["BTC"]);
    const put = harness.bucket.put;
    const writes = vi.spyOn(harness.bucket, "put").mockImplementationOnce(async (key, value) => {
      await put(key, value);
      throw new Error("R2 reply lost");
    });
    await harness.minuteTick();
    expect(harness.state.recentEvents(1)[0]).toMatchObject({
      kind: "collect_failed",
      coin: "BTC",
      interval: "1m",
      detail: { stage: "publish" },
    });
    const key = "candles/BTC/1m/2026-10-31/00.json";
    const original = await harness.bucket.get(key);
    expect(original).not.toBeNull();

    harness.at(harness.now + M1);
    await harness.minuteTick();
    expect(writes).toHaveBeenCalledTimes(1);
    expect(await harness.bucket.get(key)).toEqual(original);
  });
});

/** 归档里 `[from, to)` 的 K 线与 HL 原生逐根比对（只比归档已收录的部分）。 */
async function mismatchesAgainstHl(
  harness: ReturnType<typeof createCollectorHarness>,
  coin: string,
  interval: ArchivedTimeframe,
  from: number,
  to: number,
) {
  const archived = await harness.archive.candles(coin, interval, from, to);
  const last = archived.rows.at(-1);
  return reconcileCandles({
    archived: archived.rows,
    native: recordedCandles(coin, interval),
    from,
    to,
    archivedThrough: last === undefined ? from : last.time + TIMEFRAME_MS[interval],
  });
}

describe("首次上线：回补 + 逐轮采集", () => {
  it("REST 新采的 K 线与资金费分块保留成交笔数和 premium", async () => {
    const harness = createCollectorHarness({ start: OCT_31, fake: { listed: ["BTC"] } });
    await harness.runTicks(OCT_31, OCT_31);
    const candles = await harness.archive.candles("BTC", "15m", 0, OCT_31);
    const funding = await harness.archive.funding("BTC", 0, OCT_31);
    expect(candles.rows[0]).toHaveProperty("n", 1392);
    expect(funding.rows[0]).toHaveProperty("premium", "-0.000303809");
  });

  it("回补接口能拿到的历史；之后每 15 分钟一轮；1h / 4h / 1d 由 15m 聚合，与 HL 原生逐根一致；漏跑的轮次下一轮补齐", async () => {
    const harness = createCollectorHarness({ start: OCT_31, fake: { listed: ["BTC", "XTEN"] } });
    // 10-31 03:00 ~ 06:00 的 Cron 全没跑（模拟宕机）：之后从游标起一次补齐。
    const outage = (tick: number) => tick > OCT_31 + 3 * H1 && tick < OCT_31 + 6 * H1;
    await harness.runTicks(OCT_31, RECORDED_HL_END, outage);
    await harness.drain(RECORDED_HL_END + H1);

    for (const coin of ["BTC", "XTEN"]) {
      const base = await harness.archive.candles(coin, "15m", 0, RECORDED_HL_END);
      expect(base.rows).toEqual(recordedCandles(coin, "15m"));
      for (const interval of ["1h", "4h", "1d"] as const) {
        const archived = await harness.archive.candles(coin, interval, 0, RECORDED_HL_END);
        // 回补拿到的是 HL 原生，之后由 15m 聚合：整段与 HL 原生逐根一致，且收录到最后一根已收盘的桶。
        expect(await mismatchesAgainstHl(harness, coin, interval, 0, RECORDED_HL_END)).toEqual([]);
        expect(archived.rows.at(-1)?.time).toBe(recordedCandles(coin, interval).at(-1)?.time);
      }
      const funding = await harness.archive.funding(coin, 0, RECORDED_HL_END);
      expect(funding.rows).toEqual(recordedFunding(coin));
      expect(await harness.archive.market(coin)).toMatchObject({ revision: 1 });
    }
    // 跨月：10 月、11 月各一块。
    expect(harness.bucket.keys()).toEqual(
      expect.arrayContaining(["candles/BTC/15m/2026-10.json", "candles/BTC/15m/2026-11.json"]),
    );
    // 11-01 00:30 跑了 10-31 的对账：全对上，没有告警。
    const reconciled = harness.fake.requests.filter(
      (request) => request.type === "candleSnapshot" && request.interval === "1d",
    );
    expect(reconciled.length).toBeGreaterThanOrEqual(4);
    expect(harness.state.recentEvents(50)).toEqual([]);
  });

  it("有部署的币整点资金费还没出：本小时内每分钟再抓，最多到整点后 30 分钟；没部署的抓不到就等下一个整点（SIG-206）", async () => {
    // 预录资金费只到 11-01 01:00：02:00 的结算一直拿不到
    const at = Date.UTC(2026, 10, 1, 2);
    const fundingRequests = (harness: ReturnType<typeof createCollectorHarness>) =>
      harness.fake.requests.filter((request) => request.type === "fundingHistory").length;

    const deployed = createCollectorHarness({ start: at, fake: { listed: ["BTC"] } });
    deployed.deployed = ["BTC"];
    await deployed.tick(at);
    await deployed.drain(at + 10 * M1);
    expect(deployed.state.pendingJob("funding:BTC")?.dueAt).toBeLessThanOrEqual(at + 11 * M1);
    await deployed.drain(at + 45 * M1);
    expect(deployed.state.pendingJob("funding:BTC")).toBeNull();
    expect(fundingRequests(deployed)).toBeGreaterThanOrEqual(29);
    expect(fundingRequests(deployed)).toBeLessThanOrEqual(31);

    const idle = createCollectorHarness({ start: at, fake: { listed: ["BTC"] } });
    await idle.tick(at);
    await idle.drain(at + 45 * M1);
    expect(idle.state.pendingJob("funding:BTC")).toBeNull();
    expect(fundingRequests(idle)).toBe(1);
  });

  it("可回测区间：按币种、周期写进覆盖范围索引", async () => {
    const harness = createCollectorHarness({ start: OCT_31, fake: { listed: ["BTC"] } });
    await harness.runTicks(OCT_31, OCT_31 + H1);
    const index = (await harness.bucket.get("coverage.json")) as {
      markets: { coin: string; candles: Record<string, unknown>; funding: unknown }[];
    };
    expect(index.markets).toEqual([
      {
        coin: "BTC",
        candles: {
          "15m": { from: Date.UTC(2026, 9, 29), to: OCT_31 + H1 },
          "1h": { from: Date.UTC(2026, 9, 29), to: OCT_31 + H1 },
          "4h": { from: Date.UTC(2026, 9, 29), to: OCT_31 },
          "1d": { from: Date.UTC(2026, 9, 29), to: OCT_31 },
        },
        funding: {
          from: recordedFunding("BTC")[0]?.time,
          to: (recordedFunding("BTC").find((rate) => rate.time > OCT_31 + H1)?.time ?? 0) + 1,
        },
      },
    ]);
  });
});

describe("补洞", () => {
  it("缺口超出 HL 回溯窗口：记一条缺口事件；落在缺口里的长周期桶改抓 HL 原生，缺口之后接着由 15m 聚合", async () => {
    // 回溯窗口缩到 8 根，宕机 6 小时（24 根 15m）就补不回来。
    const harness = createCollectorHarness({
      start: OCT_30,
      fake: { listed: ["BTC"], candleLimit: 8 },
    });
    await harness.runTicks(OCT_30, OCT_30);
    await harness.runTicks(OCT_30 + 6 * H1, OCT_30 + 12 * H1);

    const [gap] = harness.state
      .recentEvents(10)
      .filter((event) => event.kind === "gap_unrecoverable");
    expect(gap).toMatchObject({
      coin: "BTC",
      interval: "15m",
      // HL 的「最近 N 根」含进行中的那根：06:00 抓时窗口里已收盘的最早是 04:15。
      detail: { from: OCT_30, to: OCT_30 + 4 * H1 + M15 },
    });
    const hours = await harness.archive.candles("BTC", "1h", OCT_30, OCT_30 + 12 * H1);
    expect(hours.rows.map((row) => row.time)).toEqual(
      Array.from({ length: 12 }, (_, index) => OCT_30 + index * H1),
    );
    expect(await mismatchesAgainstHl(harness, "BTC", "1h", OCT_30, OCT_30 + 12 * H1)).toEqual([]);
    expect(await mismatchesAgainstHl(harness, "BTC", "4h", OCT_30, OCT_30 + 12 * H1)).toEqual([]);
    // 15m 本身的缺口留着（补不回来就是补不回来，不造数据）。
    const base = await harness.archive.candles("BTC", "15m", OCT_30, OCT_30 + 4 * H1);
    expect(base.rows).toEqual([]);
  });
});

describe("新币自动纳入", () => {
  it("整点刷新列表时发现新币：排一次性回补（各周期原生 K 线 + 资金费 + 市场参数）", async () => {
    const harness = createCollectorHarness({ start: OCT_31, fake: { listed: ["BTC"] } });
    await harness.runTicks(OCT_31, OCT_31);
    expect(await harness.archive.market("XTEN")).toBeNull();

    harness.fake.listed.add("XTEN");
    await harness.runTicks(OCT_31 + M15, OCT_31 + H1);
    expect(harness.state.activeCoins()).toEqual(["BTC", "XTEN"]);
    expect(await harness.archive.market("XTEN")).toEqual({
      value: {
        coin: "XTEN",
        szDecimals: 0,
        maxLeverage: 3,
        marginTiers: [{ lowerBound: "0", maxLeverage: 3 }],
      },
      revision: 1,
    });
    for (const interval of ["15m", "1h", "4h", "1d"] as const) {
      const slice = await harness.archive.candles("XTEN", interval, 0, OCT_31 + H1);
      expect(slice.rows[0]?.time, interval).toBe(recordedCandles("XTEN", interval)[0]?.time);
    }
    expect((await harness.archive.funding("XTEN", 0, OCT_31 + H1)).rows).toEqual(
      recordedFunding("XTEN").filter((rate) => rate.time < OCT_31 + H1),
    );

    // 下架：从列表消失就停采，已归档的数据不动。
    const coverage = createArchiveCoverageReader(harness.bucket);
    const before = await coverage.market("XTEN");
    expect(before).toMatchObject({ coin: "XTEN" });
    harness.fake.listed.delete("XTEN");
    await harness.runTicks(OCT_31 + 2 * H1, OCT_31 + 2 * H1);
    expect(harness.state.activeCoins()).toEqual(["BTC"]);
    expect(await coverage.market("XTEN", { includeInactive: true })).toMatchObject({
      coin: "XTEN",
      active: false,
      candles: { "15m": { from: before?.candles["15m"]?.from } },
    });
  });
});

describe("节流", () => {
  it("按每分钟权重预算分摊到后面几分钟；有活跃部署的币在收盘时先抓", async () => {
    const harness = createCollectorHarness({ start: OCT_31, fake: { listed: ["BTC", "XTEN"] } });
    await harness.runTicks(OCT_31, OCT_31);
    harness.deployed = ["XTEN"];
    harness.weightPerMinute = 20;
    harness.fake.requests.length = 0;

    const tick = OCT_31 + M15;
    await harness.tick(tick);
    harness.at(tick + 5_000);
    await harness.drainOnce();
    // 预算 20 / 分钟 = 每分钟一次 candleSnapshot：收盘这一分钟只抓有部署的 XTEN。
    expect(harness.fake.requests).toEqual([
      { type: "candleSnapshot", coin: "XTEN", interval: "15m" },
    ]);
    const second = await harness.drainOnce();
    expect(second.nextWakeAt).toBeGreaterThanOrEqual(tick + 60_000);
    expect(harness.fake.requests).toHaveLength(1);

    await harness.drain(tick + 10 * 60_000);
    expect(harness.fake.requests.map((request) => request.coin)).toEqual(["XTEN", "BTC"]);
    const spends = harness.state.spendsSince(0);
    for (const spend of spends) {
      const inWindow = spends.filter(
        (other) => other.at > spend.at - 60_000 && other.at <= spend.at,
      );
      expect(inWindow.reduce((sum, other) => sum + other.weight, 0)).toBeLessThanOrEqual(20);
    }
  });

  it("盘中检查花的权重不占 15m 采集自己那一份（SIGLA-1878）：盘中刚花了 300，采集照样用它的 300", async () => {
    const harness = createCollectorHarness({ start: OCT_31, fake: { listed: ["BTC", "XTEN"] } });
    await harness.runTicks(OCT_31, OCT_31);
    harness.weightPerMinute = 300;
    harness.fake.requests.length = 0;

    const tick = OCT_31 + M15;
    await harness.tick(tick);
    harness.at(tick + 5_000);
    harness.state.recordSpend({ at: tick + 4_000, weight: 300, source: "intrabar" });
    await harness.drainOnce();
    expect(harness.fake.requests.map((request) => request.coin)).toEqual(["BTC", "XTEN"]);
  });

  it("被 HL 限流（429）：记事件，任务退避重试，本轮暂停一个窗口", async () => {
    const harness = createCollectorHarness({ start: OCT_31, fake: { listed: ["BTC"] } });
    await harness.runTicks(OCT_31, OCT_31);
    const tick = OCT_31 + M15;
    await harness.tick(tick);
    harness.at(tick + 5_000);
    harness.fake.failNext(429);
    const result = await harness.drainOnce();
    expect(result.nextWakeAt).toBe(harness.now + 60_000);
    expect(harness.state.recentEvents(5)[0]).toMatchObject({
      kind: "collect_failed",
      coin: "BTC",
      detail: { status: 429, attempts: 1 },
    });
    await harness.drain(tick + 5 * 60_000);
    const slice = await harness.archive.candles("BTC", "15m", OCT_31, tick + M15);
    expect(slice.rows.map((row) => row.time)).toEqual([OCT_31]);
  });
});

describe("每日对账与数据修订号", () => {
  it("聚合 K 线与 HL 原生对不上：只记告警事件，不自动改数据（修订号不变）", async () => {
    const harness = createCollectorHarness({ start: OCT_30, fake: { listed: ["BTC"] } });
    await harness.runTicks(OCT_30, OCT_31);

    // 模拟聚合出错：把 10-30 10:00 那根 1h 的收盘价写坏（修订 1 本身）。
    const key = "candles/BTC/1h/2026-10.json";
    const chunk = CandleChunkSchema.parse(await harness.bucket.get(key));
    const broken = OCT_30 + 10 * H1;
    harness.bucket.overwrite(key, {
      ...chunk,
      candles: chunk.candles.map(([time, open, high, low, close, volume, n]) =>
        time === broken
          ? [time, open, high, low, "1.0", volume, 1]
          : [time, open, high, low, close, volume, n],
      ),
    });
    const before = await harness.archive.candles("BTC", "1h", OCT_30, OCT_31);
    expect(before.revision).toBe(1);

    await harness.runTicks(OCT_31 + M15, OCT_31 + 2 * H1);
    const events = harness.state.recentEvents(10);
    expect(events.find((event) => event.kind === "reconcile_mismatch")).toMatchObject({
      coin: "BTC",
      interval: "1h",
      detail: {
        day: OCT_30,
        count: 1,
        mismatches: [{ kind: "field_mismatch", time: broken, fields: ["close", "n"] }],
      },
    });
    expect(await harness.archive.candles("BTC", "1h", OCT_30, OCT_31)).toEqual(before);
    expect(harness.state.isReconciled("BTC", "1h", OCT_30)).toBe(true);
  });

  it("00:00 那轮 Cron 漏了：下个整点补排前一天的对账；对过的日子不再排", async () => {
    const harness = createCollectorHarness({ start: OCT_30, fake: { listed: ["BTC"] } });
    await harness.runTicks(OCT_30, OCT_31 - M15);
    // 跳过 10-31 00:00 那一轮，从 00:15 起接着跑到 02:00
    await harness.runTicks(OCT_31 + M15, OCT_31 + 2 * H1);
    expect(harness.state.isReconciled("BTC", "1h", OCT_30)).toBe(true);
    const reconcileRequests = () =>
      harness.fake.requests.filter(
        (request) => request.type === "candleSnapshot" && request.interval !== "15m",
      ).length;
    const afterFirst = reconcileRequests();
    await harness.runTicks(OCT_31 + 2 * H1 + M15, OCT_31 + 3 * H1);
    expect(reconcileRequests()).toBe(afterFirst);
  });
});

describe("行情流（SIGLA-2268）：15m 改由 HL WebSocket 采集，REST 兜底", () => {
  /**
   * 预录行情当作 WS 推送：没成交的根 HL 不推（2026-11-12 mainnet 实测），订阅在 `liveSince` 确认；只露出此刻已经开盘的根
   *（未来的推送还没发生）。
   */
  function recordedStream(
    harness: ReturnType<typeof createCollectorHarness>,
    liveSince: number | null,
  ) {
    const bars = new Map(
      ["BTC", "XTEN"].map((coin) => [
        coin,
        new Map(
          recordedCandles(coin, "15m")
            .filter((candle) => candle.volume !== "0.0")
            .map((candle) => [candle.time, candle]),
        ),
      ]),
    );
    return {
      bars: (coin: string) => {
        const pushed = bars.get(coin);
        if (pushed === undefined) return null;
        const started = [...pushed].filter(([time]) => time <= harness.now);
        return { liveSince, bars: new Map(started) };
      },
    };
  }

  it("流一直连着：15m 不再打 candleSnapshot，没成交的根按前收补，归档与 HL 原生逐根一致；长周期照常聚合、对账", async () => {
    const harness = createCollectorHarness({ start: OCT_31, fake: { listed: ["BTC", "XTEN"] } });
    await harness.runTicks(OCT_31, OCT_31);
    harness.stream = recordedStream(harness, OCT_31 - 60_000);
    harness.fake.requests.length = 0;

    await harness.runTicks(OCT_31 + M15, RECORDED_HL_END);
    await harness.drain(RECORDED_HL_END + H1);

    expect(
      harness.fake.requests.filter(
        (request) => request.type === "candleSnapshot" && request.interval === "15m",
      ),
    ).toEqual([]);
    for (const coin of ["BTC", "XTEN"]) {
      const base = await harness.archive.candles(coin, "15m", 0, RECORDED_HL_END);
      expect(base.rows).toEqual(recordedCandles(coin, "15m"));
      for (const interval of ["1h", "4h", "1d"] as const) {
        expect(await mismatchesAgainstHl(harness, coin, interval, 0, RECORDED_HL_END)).toEqual([]);
      }
    }
    expect(harness.state.recentEvents(50)).toEqual([]);
  });

  it("流断过、晚于要取的那根才重新订阅上：这一轮改走 REST，之后接着从流里取", async () => {
    const harness = createCollectorHarness({ start: OCT_31, fake: { listed: ["BTC", "XTEN"] } });
    await harness.runTicks(OCT_31, OCT_31);
    const resubscribed = OCT_31 + M15 + 30_000;
    harness.stream = recordedStream(harness, resubscribed);
    harness.fake.requests.length = 0;

    await harness.runTicks(OCT_31 + M15, OCT_31 + 3 * M15);

    const rest15m = harness.fake.requests.filter(
      (request) => request.type === "candleSnapshot" && request.interval === "15m",
    );
    // OCT_31 这根（订阅前开盘）走 REST；OCT_31 + 15m 那根开盘时也还没订阅上，同样走 REST；之后从流里取。
    expect(rest15m.map((request) => request.coin)).toEqual(["BTC", "XTEN", "BTC", "XTEN"]);
    for (const coin of ["BTC", "XTEN"]) {
      const base = await harness.archive.candles(coin, "15m", OCT_31, OCT_31 + 3 * M15);
      expect(base.rows).toEqual(
        recordedCandles(coin, "15m").filter(
          (candle) => candle.time >= OCT_31 && candle.time < OCT_31 + 3 * M15,
        ),
      );
    }
  });

  it("某币一直没有推送、停住超过 2 根：改用 REST 核对一次，照常过预算闸（订阅静默坏掉也能补上）", async () => {
    const harness = createCollectorHarness({ start: OCT_31, fake: { listed: ["BTC", "XTEN"] } });
    await harness.runTicks(OCT_31, OCT_31);
    const live = recordedStream(harness, OCT_31 - 60_000);
    // XTEN 的订阅「静默坏了」：确认过，却再没推送
    harness.stream = {
      bars: (coin) =>
        coin === "XTEN" ? { liveSince: OCT_31 - 60_000, bars: new Map() } : live.bars(coin),
    };
    harness.fake.requests.length = 0;

    // 停住 1 根、2 根：还等推送
    await harness.runTicks(OCT_31 + M15, OCT_31 + 2 * M15);
    expect(harness.fake.requests).toEqual([]);

    // 停住第 3 根：改用 REST 核对，三根一次补齐
    await harness.runTicks(OCT_31 + 3 * M15, OCT_31 + 3 * M15);
    expect(harness.fake.requests).toEqual([
      { type: "candleSnapshot", coin: "XTEN", interval: "15m" },
    ]);
    expect(harness.state.spendsSince(0).at(-1)).toMatchObject({ source: "collection" });
    const base = await harness.archive.candles("XTEN", "15m", OCT_31, OCT_31 + 3 * M15);
    expect(base.rows).toEqual(
      recordedCandles("XTEN", "15m").filter(
        (candle) => candle.time >= OCT_31 && candle.time < OCT_31 + 3 * M15,
      ),
    );
  });

  it("从流里取不花 HL 权重：采集预算只有 20 / 分钟，两个币也在收盘那一分钟一起收完", async () => {
    const harness = createCollectorHarness({ start: OCT_31, fake: { listed: ["BTC", "XTEN"] } });
    await harness.runTicks(OCT_31, OCT_31);
    harness.stream = recordedStream(harness, OCT_31 - 60_000);
    harness.weightPerMinute = 20;
    harness.state.recordSpend({ at: OCT_31 + M15, weight: 600, source: "collection" });

    const tick = OCT_31 + M15;
    await harness.tick(tick);
    harness.at(tick + 5_000);
    await harness.drainOnce();

    for (const coin of ["BTC", "XTEN"]) {
      const cursor = harness.state.series(coin, { kind: "candles", interval: "15m" });
      expect(cursor?.last).toBe(OCT_31);
    }
  });
});

describe("预测资金费率归档", () => {
  it("请求跨分钟时只把预测值归给收到响应的分钟，封块待写期间保持可读", async () => {
    const start = OCT_31 + H1 - 1;
    const harness = createCollectorHarness({ start });
    const buffer = harness.predictedFundingBuffer;
    const tick = runPredictedFundingTick({
      hl: {
        predictedFundings: () => {
          harness.at(start + 2);
          return harness.hl.predictedFundings();
        },
      },
      buffer,
      state: harness.state,
      now: () => harness.now,
      shares: weightShares("collector", false, true),
      putIfAbsent: harness.putNewChunk,
    });
    await tick;
    expect(buffer.recent("BTC", start - M1, start + 1)).toEqual([]);
    const recent = buffer.recent("BTC", start + 1, start + M1 + 1);
    expect(recent).toEqual([[start + 2, expect.any(Array)]]);
    buffer.sealOldestHour(start + H1 + 1);
    expect(buffer.recent("BTC", start + 1, start + M1 + 1)).toEqual(recent);
  });
  it("同一 UTC 分钟只取样一次，整点封块，按币保留各平台及上游空值", async () => {
    const start = Date.UTC(2026, 9, 31, 23, 58, 2);
    const harness = createCollectorHarness({ start });
    await harness.predictedFundingTick();
    await harness.predictedFundingTick();
    harness.at(start + 60_000);
    await harness.predictedFundingTick();

    const key = "predicted-fundings/BTC/2026-10-31/23.json";
    expect(await harness.bucket.get(key)).toBeNull();
    expect(harness.state.spendsSince(start - 1)).toEqual([
      { at: start, weight: 20, source: "predictedFundings" },
      { at: start + 60_000, weight: 20, source: "predictedFundings" },
    ]);

    harness.at(start + 120_000);
    await harness.predictedFundingTick();
    const venues = [
      [
        "BinPerp",
        { fundingRate: "-0.00001320", nextFundingTime: 1793491200000, fundingIntervalHours: 8 },
      ],
      ["HlPerp", { fundingRate: "0.0000125", nextFundingTime: 1793491200000 }],
      ["BybitPerp", null],
      ["FuturePerp", { fundingRate: "0", nextFundingTime: 1793491200000 }],
    ];
    expect(await harness.bucket.get(key)).toEqual({
      v: 1,
      coin: "BTC",
      hour: Date.UTC(2026, 9, 31, 23),
      revision: 1,
      samples: [
        [start, venues],
        [start + 60_000, venues],
      ],
    });
    expect(await harness.bucket.get("predicted-fundings/XTEN/2026-10-31/23.json")).toMatchObject({
      coin: "XTEN",
    });
    expect(await harness.bucket.get("predicted-fundings/BTC/2026-11-01/00.json")).toBeNull();
  });
  it("连续三次请求失败留空并触发本小时告警，成功后重置计数", async () => {
    const start = Date.UTC(2026, 9, 31, 23, 53, 2);
    const harness = createCollectorHarness({ start });
    const alerts = () =>
      evaluateStrategyAlerts(
        {
          evaluations: { lastHour: { total: 0, failed: 0 }, baseline: { total: 0, failed: 0 } },
          sandboxWorkersToday: 0,
          collection: collectionHealth(harness.state, harness.now),
        },
        DEFAULT_ALERT_CONFIG,
      );
    await harness.predictedFundingTick();
    harness.fake.failNext(500, 429, 503);
    for (let offset = 1; offset <= 3; offset += 1) {
      harness.at(start + offset * 60_000);
      await harness.predictedFundingTick();
      expect(alerts()).toEqual(
        offset === 3 ? [{ kind: "predicted_fundings_failed", attempts: 3 }] : [],
      );
    }
    expect(harness.state.spendsSince(harness.now - 1)).toEqual([
      { at: harness.now, weight: 20, source: "predictedFundings" },
    ]);
    harness.at(start + 4 * 60_000);
    await harness.predictedFundingTick();
    harness.fake.failNext(500);
    harness.at(start + 5 * 60_000);
    await harness.predictedFundingTick();
    expect(harness.state.recentEvents(1)).toMatchObject([
      { kind: "predicted_fundings_failed", detail: { attempts: 1, status: 500 } },
    ]);
    expect(alerts()).toEqual([{ kind: "predicted_fundings_failed", attempts: 3 }]);

    harness.at(Date.UTC(2026, 10, 1, 0, 0, 2));
    await harness.predictedFundingTick();
    const chunk = await harness.bucket.get("predicted-fundings/BTC/2026-10-31/23.json");
    expect(chunk).toMatchObject({
      samples: [
        [start, expect.any(Array)],
        [start + 4 * 60_000, expect.any(Array)],
      ],
    });
    harness.at(start + 65 * 60_000);
    expect(alerts()).toEqual([]);
  });

  it("流回退且 15m 采集即将到期时让出权重，窗口腾出后正常取样", async () => {
    const start = Date.UTC(2026, 9, 31, 23, 14, 20);
    const harness = createCollectorHarness({ start });
    await harness.predictedFundingTick(weightShares("collector", true));
    expect(harness.fake.requests).toEqual([]);
    expect(harness.state.spendsSince(start - 1)).toEqual([]);

    harness.at(start + 120_000);
    harness.state.recordSpend({ at: harness.now, weight: 290, source: "account" });
    await harness.predictedFundingTick();
    expect(harness.fake.requests).toEqual([]);

    harness.at(start + 180_000);
    await harness.predictedFundingTick();
    expect(harness.fake.requests).toMatchObject([{ type: "predictedFundings" }]);
  });
});
