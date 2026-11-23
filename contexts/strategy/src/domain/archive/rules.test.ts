import { describe, expect, it } from "vitest";

import type { ArchiveCandle } from "../value-objects/marketData";
import { TIMEFRAME_MS } from "../value-objects/timeframe";
import {
  fundingRetryAt,
  JOB_PRIORITY,
  jobKey,
  jobsForTick,
  RECONCILE_DELAY_MS,
} from "./collectionJobs";
import { acceptCandles, acceptFunding, candleFetchStart, needsNativeFill } from "./continuity";
import { reconcileCandles } from "./reconciliation";
import { chunkRevisionAsOf, EMPTY_MANIFEST, recordCorrection } from "./revisions";
import { checkBudget, checkShare, hlInfoWeight, weightShares } from "./throttle";

const NONE_RECONCILED = () => false;

// 行情归档的纯规则：对账、修订号、HL 权重与滑动窗口、补洞判定、采集排期。

const M15 = TIMEFRAME_MS["15m"];
const H1 = TIMEFRAME_MS["1h"];
const T0 = Date.UTC(2026, 9, 30);

function bar(time: number, close = "1"): ArchiveCandle {
  return { time, open: "1", high: "1", low: "1", close, volume: "1" };
}

describe("对账", () => {
  it("按十进制比（77534.0 = 77534）；缺失与字段不一致分开报；只比到归档已收录的末端", () => {
    const archived = [bar(T0, "77534"), bar(T0 + H1, "2"), bar(T0 + 3 * H1)];
    const native = [bar(T0, "77534.0"), bar(T0 + H1, "2.5"), bar(T0 + 2 * H1), bar(T0 + 4 * H1)];
    expect(
      reconcileCandles({
        archived,
        native,
        from: T0,
        to: T0 + TIMEFRAME_MS["1d"],
        archivedThrough: T0 + 4 * H1,
      }),
    ).toEqual([
      { kind: "field_mismatch", time: T0 + H1, fields: ["close"] },
      { kind: "missing_in_archive", time: T0 + 2 * H1 },
      { kind: "missing_in_hl", time: T0 + 3 * H1 },
    ]);
  });
});

describe("数据修订号", () => {
  it("每块默认修订 1；更正时整份归档计数 +1，只登记被更正的块", () => {
    const first = recordCorrection(EMPTY_MANIFEST, ["a.json", "b.json"]);
    expect(first.revision).toBe(2);
    const second = recordCorrection(first.manifest, ["a.json"]);
    expect(second.manifest).toEqual({ current: 3, chunks: { "a.json": [2, 3], "b.json": [2] } });
    expect(chunkRevisionAsOf(second.manifest, "c.json")).toBe(1);
    expect(chunkRevisionAsOf(second.manifest, "a.json")).toBe(3);
  });

  it("按修订号 R 复现：每块取 ≤ R 的最新修订", () => {
    const { manifest } = recordCorrection(recordCorrection(EMPTY_MANIFEST, ["a.json"]).manifest, [
      "a.json",
      "b.json",
    ]);
    expect(chunkRevisionAsOf(manifest, "a.json", 1)).toBe(1);
    expect(chunkRevisionAsOf(manifest, "a.json", 2)).toBe(2);
    expect(chunkRevisionAsOf(manifest, "b.json", 2)).toBe(1);
    expect(chunkRevisionAsOf(manifest, "b.json", 3)).toBe(3);
  });
});

describe("HL 权重与节流", () => {
  it("权重按官方文档：meta 20；candleSnapshot 每 60 根 +1；fundingHistory 每 20 条 +1", () => {
    expect(hlInfoWeight("meta", 0)).toBe(20);
    expect(hlInfoWeight("candleSnapshot", 59)).toBe(20);
    expect(hlInfoWeight("candleSnapshot", 5000)).toBe(103);
    expect(hlInfoWeight("fundingHistory", 500)).toBe(45);
  });

  it("滑动 60 秒窗口：超预算时给出最旧几笔滑出窗口后的时刻", () => {
    const spent = [
      { at: T0, weight: 300, source: "collection" as const },
      { at: T0 + 10_000, weight: 280, source: "collection" as const },
      { at: T0 - 70_000, weight: 600, source: "collection" as const },
    ];
    expect(checkBudget(spent, T0 + 20_000, 20, 600)).toEqual({ ok: true });
    expect(checkBudget(spent, T0 + 20_000, 40, 600)).toEqual({ ok: false, retryAt: T0 + 60_000 });
    expect(checkBudget(spent, T0 + 60_001, 40, 600)).toEqual({ ok: true });
  });

  it("普通份额先扣除停止预留（SIG-221），有在盯的部署时 15m 采集再让出盘中那 300", () => {
    expect(weightShares("collector", false)).toEqual({
      total: 558,
      collection: 558,
      intrabar: 300,
    });
    expect(weightShares("collector", true)).toEqual({ total: 558, collection: 258, intrabar: 300 });
    expect(weightShares("reader", true)).toEqual({ total: 58, collection: 0, intrabar: 58 });
  });

  it("行情流稳定时（SIGLA-2268）：15m 不再打 REST，采集只留 150 给资金费、对账与回退，空出来的给实盘账户读取", () => {
    expect(weightShares("collector", true, true)).toEqual({
      total: 558,
      collection: 150,
      intrabar: 300,
    });
    expect(weightShares("collector", false, true)).toEqual({
      total: 558,
      collection: 150,
      intrabar: 300,
    });
    // staging 不采集，有没有流都一样
    expect(weightShares("reader", true, true)).toEqual({
      total: 58,
      collection: 0,
      intrabar: 58,
    });
  });

  it("按来源分开限额：盘中检查花的不占 15m 采集自己那一份，但两者合计不超过总额", () => {
    const limits = { source: "collection", share: 300, total: 600 } as const;
    const intrabar = { at: T0, weight: 300, source: "intrabar" as const };
    // 盘中花了 300：采集照样有自己的 300。
    expect(checkShare([intrabar], T0 + 1_000, 20, limits)).toEqual({ ok: true });
    // 采集自己花到 290：再要 20 就超了自己那一份。
    const own = { at: T0 + 2_000, weight: 290, source: "collection" as const };
    expect(checkShare([intrabar, own], T0 + 3_000, 20, limits)).toEqual({
      ok: false,
      retryAt: T0 + 62_000,
    });
    // 盘中花了 590：合计也不许超。
    const heavy = { ...intrabar, weight: 590 };
    expect(checkShare([heavy], T0 + 1_000, 20, limits)).toEqual({
      ok: false,
      retryAt: T0 + 60_000,
    });
  });
});

describe("补洞判定", () => {
  const cursor = { first: T0 - 10 * M15, last: T0 - M15, continuousSince: T0 - 10 * M15 };

  it("只收游标之后、已收盘的 K 线；进行中的那根不收", () => {
    const fetched = [bar(T0 - M15), bar(T0), bar(T0 + M15), bar(T0 + 2 * M15)];
    const accepted = acceptCandles({ cursor, interval: "15m", fetched, now: T0 + 2 * M15 + 5000 });
    expect(accepted.rows.map((row) => row.time)).toEqual([T0, T0 + M15]);
    expect(accepted.cursor).toEqual({ ...cursor, last: T0 + M15 });
    expect(accepted.gaps).toEqual([]);
    expect(candleFetchStart(cursor, "15m")).toBe(T0);
  });

  it("抓回来的第一根晚于游标的下一根 = 超出回溯窗口的缺口：连续起点跳到缺口之后", () => {
    const fetched = [bar(T0 + 4 * M15), bar(T0 + 5 * M15)];
    const accepted = acceptCandles({ cursor, interval: "15m", fetched, now: T0 + H1 * 3 });
    expect(accepted.gaps).toEqual([{ from: T0, to: T0 + 4 * M15 }]);
    expect(accepted.cursor?.continuousSince).toBe(T0 + 4 * M15);
    expect(
      needsNativeFill({
        base: accepted.cursor ?? cursor,
        aggregated: { first: 0, last: T0 - H1, continuousSince: 0 },
        interval: "1h",
      }),
    ).toBe(true);
    expect(
      needsNativeFill({
        base: accepted.cursor ?? cursor,
        aggregated: { first: 0, last: T0, continuousSince: 0 },
        interval: "1h",
      }),
    ).toBe(false);
  });

  it("资金费：只收游标之后，去重升序", () => {
    const rates = [
      { time: T0 + 2, rate: "0.1" },
      { time: T0 + 1, rate: "0.2" },
      { time: T0 + 2, rate: "0.1" },
    ];
    const accepted = acceptFunding({
      cursor: { first: T0 - H1, last: T0 + 1, continuousSince: T0 - H1 },
      fetched: rates,
    });
    expect(accepted.rows).toEqual([{ time: T0 + 2, rate: "0.1" }]);
    expect(accepted.cursor).toMatchObject({ first: T0 - H1, last: T0 + 2 });
  });
});

describe("采集排期", () => {
  const coins = ["BTC", "ETH", "SOL"];

  it("每轮 15m：有活跃部署的币优先；收盘后留几秒再抓；不在整点不刷列表、不抓资金费", () => {
    const jobs = jobsForTick({
      scheduledTime: T0 + M15 + 1234,
      coins,
      deployedCoins: new Set(["SOL"]),
      isReconciled: NONE_RECONCILED,
    });
    expect(jobs.map((item) => [jobKey(item.job), item.priority])).toEqual([
      ["candles:BTC:15m", JOB_PRIORITY.candles],
      ["candles:ETH:15m", JOB_PRIORITY.candles],
      ["candles:SOL:15m", JOB_PRIORITY.deployedCandles],
    ]);
    expect(jobs.every((item) => item.dueAt > T0 + M15 && item.dueAt < T0 + M15 + 60_000)).toBe(
      true,
    );
  });

  it("整点资金费还没出：有部署的币本小时内每分钟再抓，最多到整点后 30 分钟；拿到了、或没部署就不再抓（SIG-206）", () => {
    const hour = T0 + H1;
    expect(fundingRetryAt({ deployed: true, latest: hour - H1, now: hour + 5_000 })).toBe(
      hour + 65_000,
    );
    expect(fundingRetryAt({ deployed: true, latest: null, now: hour + 29 * 60_000 })).toBe(
      hour + 30 * 60_000,
    );
    expect(
      fundingRetryAt({ deployed: true, latest: hour - H1, now: hour + 29 * 60_000 + 1 }),
    ).toBeNull();
    expect(fundingRetryAt({ deployed: true, latest: hour + 12, now: hour + 5_000 })).toBeNull();
    expect(fundingRetryAt({ deployed: false, latest: hour - H1, now: hour + 5_000 })).toBeNull();
  });

  it("整点的资金费：有活跃部署的币和它的 15m 同一档先抓（SIG-206：1m 部署整点那根等资金费）", () => {
    const funding = jobsForTick({
      scheduledTime: T0 + H1,
      coins,
      deployedCoins: new Set(["SOL"]),
      isReconciled: NONE_RECONCILED,
    })
      .filter((item) => item.job.kind === "funding")
      .map((item) => [jobKey(item.job), item.priority]);
    expect(funding).toEqual([
      ["funding:BTC", JOB_PRIORITY.funding],
      ["funding:ETH", JOB_PRIORITY.funding],
      ["funding:SOL", JOB_PRIORITY.deployedCandles],
    ]);
  });

  it("整点刷新币列表（新币自动纳入）并抓资金费；最近 2 天还没对过账的日子排对账（日终后错开 30 分钟）", () => {
    const keys = (scheduledTime: number) =>
      jobsForTick({
        scheduledTime,
        coins,
        deployedCoins: new Set(),
        isReconciled: NONE_RECONCILED,
      }).map((item) => jobKey(item.job));
    expect(keys(T0 + H1)).toEqual(expect.arrayContaining(["universe", "funding:BTC"]));
    expect(keys(T0 + M15).some((key) => key.startsWith("reconcile:"))).toBe(false);
    const midnight = jobsForTick({
      scheduledTime: T0,
      coins,
      deployedCoins: new Set(),
      isReconciled: NONE_RECONCILED,
    });
    const reconcile = midnight.filter((item) => item.job.kind === "reconcile");
    // 前一天与前两天，各 3 个币 × 3 个周期
    expect(reconcile).toHaveLength(2 * coins.length * 3);
    expect(reconcile[0]).toMatchObject({
      job: { day: T0 - TIMEFRAME_MS["1d"] },
      dueAt: T0 + RECONCILE_DELAY_MS,
    });
  });

  it("对过账的日子不再排；00:00 那轮漏了，下个整点照样排上前一天", () => {
    const yesterday = T0 - TIMEFRAME_MS["1d"];
    const reconciledBefore = (_coin: string, _interval: string, day: number) => day < yesterday;
    const oneAm = jobsForTick({
      scheduledTime: T0 + H1,
      coins: ["BTC"],
      deployedCoins: new Set(),
      isReconciled: reconciledBefore,
    }).filter((item) => item.job.kind === "reconcile");
    expect(oneAm.map((item) => [jobKey(item.job), item.dueAt])).toEqual([
      [`reconcile:BTC:1h:${yesterday}`, T0 + H1],
      [`reconcile:BTC:4h:${yesterday}`, T0 + H1],
      [`reconcile:BTC:1d:${yesterday}`, T0 + H1],
    ]);
  });

  it("首次上线（还没有币表）：任何一轮都先刷列表", () => {
    expect(
      jobsForTick({
        scheduledTime: T0 + M15,
        coins: [],
        deployedCoins: new Set(),
        isReconciled: NONE_RECONCILED,
      }).map((item) => jobKey(item.job)),
    ).toEqual(["universe"]);
  });
});
