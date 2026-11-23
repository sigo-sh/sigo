import { describe, expect, it } from "vitest";

import { createInfoClientOver, NetworkConfig } from "@sigla/shared-kernel/server";

import type { IntrabarWatch } from "../../domain/archive/intrabarWatch";
import type { ArchiveCandle } from "../../domain/value-objects/marketData";
import { createHlMarketData } from "../../infrastructure/hyperliquid/hlMarketData";
import { createNodeSqliteStorage } from "../../infrastructure/sqlite/__fixtures__/nodeSqliteStorage";
import { ARCHIVE_COLLECTOR_SCHEMA_MIGRATIONS } from "../../infrastructure/sqlite/collectorMigrations";
import { createSqliteCollectorRepository } from "../../infrastructure/sqlite/collectorRepository";
import { createSqliteIntrabarRepository } from "../../infrastructure/sqlite/intrabarRepository";
import { migrateStrategySchema } from "../../infrastructure/sqlite/migrate";
import { FakeHyperliquidInfo } from "../../testing/fakeHyperliquid";
import { runIntrabarCheck, type IntrabarDeps } from "./intrabar";
import type { IntrabarCheckRequest, IntrabarCheckResult } from "./ports";

// 盘中检查在采集 DO 一侧（spec §5，SIGLA-1878）：按币拉 1m（币多了改 allMids）、集中比对各部署的触发区间、只唤醒可能触发的
// 所有者 DO；HL 请求计入权重节流；拉到的 1m 按小时写进归档（只有 production）。真 SQLite + 内存 R2 + HL 替身（经 SDK）。

const M1 = 60_000;
const T0 = Date.UTC(2031, 2, 1, 4);
const H4 = 4 * 60 * M1;

function minute(time: number, low: number, high = low): ArchiveCandle {
  return {
    time,
    open: String(high),
    high: String(high),
    low: String(low),
    close: String(low),
    volume: "1",
    n: 1,
  };
}

/** 从 T0 起每分钟 85000，`dips` 里的那几分钟最低价跌到给的价。 */
function series(count: number, dips: Readonly<Record<number, number>> = {}): ArchiveCandle[] {
  return Array.from({ length: count }, (_, index) =>
    minute(T0 + index * M1, dips[index] ?? 85_000, 85_000),
  );
}

function watch(overrides: Partial<IntrabarWatch> = {}): IntrabarWatch {
  return {
    deploymentId: "d1",
    coin: "BTC",
    from: T0,
    to: T0 + H4,
    below: "80000",
    above: null,
    openPending: false,
    ...overrides,
  };
}

function harness(
  options: { readonly intrabarShare?: number; readonly ordinaryTotal?: number } = {},
) {
  const storage = createNodeSqliteStorage();
  migrateStrategySchema(storage, ARCHIVE_COLLECTOR_SCHEMA_MIGRATIONS, () => new Date(0));
  const ledger = createSqliteCollectorRepository(storage.sql);
  const state = createSqliteIntrabarRepository(storage);
  const fake = new FakeHyperliquidInfo();
  const network = new NetworkConfig(null);
  network.lockNetwork("mainnet");
  const hl = createHlMarketData(createInfoClientOver(network, () => fake.transport));
  const calls: { owner: string; request: IntrabarCheckRequest }[] = [];
  let clock = T0;
  const h = {
    fake,
    ledger,
    state,
    calls,
    /** 所有者 DO 的答复（缺省：都没触发、没有新区间要报）。 */
    reply: (_owner: string, _request: IntrabarCheckRequest): IntrabarCheckResult => ({
      resolved: [],
    }),
    at(time: number) {
      clock = time;
    },
    deps(): IntrabarDeps {
      return {
        hl,
        state,
        collectorState: ledger,
        owners: {
          check: (owner, request) => {
            calls.push({ owner, request });
            return Promise.resolve(h.reply(owner, request));
          },
        },
        archiveMinutes: false,
        now: () => clock,
        shares: {
          total: options.ordinaryTotal ?? 600,
          collection: 300,
          intrabar: options.intrabarShare ?? 300,
        },
      };
    },
    run() {
      return runIntrabarCheck(h.deps());
    },
  };
  return h;
}

describe("按 1m 拉、集中比对、只唤醒碰到区间的部署", () => {
  it("每个被盯的币从这根开盘拉起；碰到区间的按所有者分组唤醒，带上这根开盘以来已收盘的 1m；没碰到的不唤醒", async () => {
    const h = harness();
    h.fake.setMinuteCandles("BTC", series(4, { 2: 79_000 }));
    h.fake.setMinuteCandles("ETH", [minute(T0, 3_000)]);
    h.state.replaceWatches("owner-a", [
      watch(),
      watch({ deploymentId: "d2", coin: "ETH", below: "2000" }),
    ]);
    h.state.replaceWatches("owner-b", [watch({ deploymentId: "d3", below: "50000" })]);
    h.at(T0 + 3 * M1 + 2_000);

    const result = await h.run();

    expect(h.calls).toEqual([
      {
        owner: "owner-a",
        request: {
          watches: [{ deploymentId: "d1", from: T0 }],
          minutes: { BTC: series(3, { 2: 79_000 }) },
        },
      },
    ]);
    expect(result).toEqual({ woken: 1, nextWakeAt: T0 + 4 * M1 + 2_000 });
    // 两个币各一次 candleSnapshot（20 权重），记进采集同一本权重账，来源是盘中检查。
    expect(h.ledger.spendsSince(T0)).toEqual([
      { at: T0 + 3 * M1 + 2_000, weight: 20, source: "intrabar" },
      { at: T0 + 3 * M1 + 2_000, weight: 20, source: "intrabar" },
    ]);
  });

  it("下一分钟接着上次收录到的地方拉；还在区间里的照样再唤醒（所有者那边可能在等资金费）", async () => {
    const h = harness();
    h.fake.setMinuteCandles("BTC", series(6, { 4: 79_000 }));
    h.state.replaceWatches("owner-a", [watch()]);
    h.at(T0 + 3 * M1 + 2_000);
    await h.run();
    expect(h.calls).toEqual([]);

    h.at(T0 + 5 * M1 + 2_000);
    await h.run();
    h.at(T0 + 6 * M1 + 2_000);
    await h.run();
    expect(h.calls.map((call) => call.request.minutes["BTC"]?.length)).toEqual([5, 6]);
  });

  it("那根收盘后两分钟内还比：最后一分钟收盘后才拉得到，也在盘中检查", async () => {
    const h = harness();
    const bar = watch({ to: T0 + 5 * M1 });
    h.fake.setMinuteCandles("BTC", series(6, { 4: 79_000 }));
    h.state.replaceWatches("owner-a", [bar]);
    h.at(T0 + 5 * M1 + 2_000);
    const result = await h.run();
    expect(h.calls.map((call) => call.request.minutes["BTC"]?.length)).toEqual([5]);
    expect(result.nextWakeAt).toBe(T0 + 6 * M1 + 2_000);
    h.at(T0 + 7 * M1 + 2_000);
    expect(await h.run()).toEqual({ woken: 0, nextWakeAt: null });
  });

  it("开盘待定的：这根有一分钟就唤醒一次；所有者算出区间后按它比对，所有者再报「开盘待定」也不覆盖", async () => {
    const h = harness();
    h.fake.setMinuteCandles("BTC", series(3));
    const pending = watch({ below: null, openPending: true });
    h.state.replaceWatches("owner-a", [pending]);
    h.reply = () => ({
      resolved: [{ deploymentId: "d1", from: T0, band: { below: "80000", above: "90000" } }],
    });
    h.at(T0 + M1 + 2_000);
    await h.run();
    expect(h.calls).toHaveLength(1);

    h.state.replaceWatches("owner-a", [pending]);
    h.at(T0 + 3 * M1 + 2_000);
    await h.run();
    expect(h.calls).toHaveLength(1);
    expect(h.state.watchesSince(T0 + 3 * M1)).toEqual([
      { owner: "owner-a", watch: watch({ above: "90000" }) },
    ]);
  });

  it("所有者答「没有要盯的了」（平掉了 / 不是这一根）：这一根不再唤醒，同一根里再报「开盘待定」也不唤醒", async () => {
    const h = harness();
    h.fake.setMinuteCandles("BTC", series(5, { 1: 79_000 }));
    h.state.replaceWatches("owner-a", [watch()]);
    h.reply = () => ({ resolved: [{ deploymentId: "d1", from: T0, band: null }] });
    h.at(T0 + 2 * M1 + 2_000);
    expect(await h.run()).toEqual({ woken: 1, nextWakeAt: null });

    h.state.replaceWatches("owner-a", [watch({ below: null, openPending: true })]);
    h.at(T0 + 4 * M1 + 2_000);
    await h.run();
    expect(h.calls).toHaveLength(1);
  });

  it("所有者唤醒失败：只记一条事件（不含所有者），下一分钟还在区间里会再唤醒", async () => {
    const h = harness();
    h.fake.setMinuteCandles("BTC", series(4, { 1: 79_000 }));
    h.state.replaceWatches("owner-a", [watch()]);
    h.reply = () => {
      throw new Error("owner down");
    };
    h.at(T0 + 2 * M1 + 2_000);
    await h.run();
    expect(h.ledger.recentEvents(5)).toEqual([
      expect.objectContaining({
        kind: "intrabar_failed",
        coin: null,
        detail: { stage: "wake", error: "Error" },
      }),
    ]);
    h.reply = () => ({ resolved: [] });
    h.at(T0 + 3 * M1 + 2_000);
    await h.run();
    expect(h.calls).toHaveLength(2);
  });

  it("权重预算不够：这一分钟不拉，等下一分钟", async () => {
    const h = harness();
    h.fake.setMinuteCandles("BTC", series(3, { 1: 79_000 }));
    h.state.replaceWatches("owner-a", [watch()]);
    h.ledger.recordSpend({ at: T0 + 2 * M1, weight: 590, source: "collection" });
    h.at(T0 + 2 * M1 + 2_000);
    await h.run();
    expect(h.fake.requests).toEqual([]);
    expect(h.calls).toEqual([]);
  });

  it("没有在盯的：不请求 HL、不排下一次", async () => {
    const h = harness();
    h.state.replaceWatches("owner-a", [watch({ to: T0 + M1 })]);
    h.at(T0 + 4 * M1);
    expect(await h.run()).toEqual({ woken: 0, nextWakeAt: null });
    expect(h.fake.requests).toEqual([]);
  });
});

describe("币多了改 allMids：每 6 秒采样一次、合成 1m 比对", () => {
  it("超出每分钟预算的币数：一次 allMids 采所有币（2 权重），下次 6 秒后；收盘的合成 1m 碰到区间就唤醒", async () => {
    const h = harness({ intrabarShare: 20 });
    h.state.replaceWatches("owner-a", [
      watch(),
      watch({ deploymentId: "d2", coin: "ETH", below: "2000" }),
    ]);
    const samples: [number, Record<string, string>][] = [
      [T0 + 1_000, { BTC: "85000", ETH: "3000" }],
      [T0 + 7_000, { BTC: "79500", ETH: "3000" }],
      [T0 + 13_000, { BTC: "84000", ETH: "3000" }],
      [T0 + M1 + 1_000, { BTC: "84000", ETH: "3000" }],
    ];
    const results = [];
    for (const [time, mids] of samples) {
      h.fake.setMids(mids);
      h.at(time);
      results.push(await h.run());
    }

    expect(results.map((result) => result.nextWakeAt)).toEqual(
      samples.map(([time]) => time + 6_000),
    );
    expect(h.calls).toEqual([
      {
        owner: "owner-a",
        request: {
          watches: [{ deploymentId: "d1", from: T0 }],
          minutes: {
            BTC: [
              { time: T0, open: "85000", high: "85000", low: "79500", close: "84000", volume: "0" },
            ],
          },
        },
      },
    ]);
    expect(h.ledger.spendsSince(T0).map((spend) => spend.weight)).toEqual([2, 2, 2, 2]);
  });

  it("staging 给 1m / 5m 部署拉近期 1m 花掉的那份不算盘中能用的（SIG-206）：放不下就改 allMids，不挤掉在盯的币", async () => {
    const h = harness({ intrabarShare: 58, ordinaryTotal: 58 });
    h.state.replaceWatches("owner-a", [
      watch(),
      watch({ deploymentId: "d2", coin: "ETH", below: "2000" }),
      watch({ deploymentId: "d3", coin: "SOL", below: "100" }),
    ]);
    h.at(T0 + 1_000);
    h.ledger.recordSpend({ at: T0, source: "minuteFeed", weight: 40 });
    h.fake.setMids({ BTC: "85000", ETH: "3000", SOL: "150" });
    expect((await h.run()).nextWakeAt).toBe(T0 + 7_000);
    expect(h.fake.requests.map((request) => request.type)).toEqual(["allMids"]);

    // 没有近期 1m 的花销：两个币按 1m 拉放得下。
    const quiet = harness({ intrabarShare: 58, ordinaryTotal: 58 });
    quiet.state.replaceWatches("owner-a", [
      watch(),
      watch({ deploymentId: "d2", coin: "ETH", below: "2000" }),
    ]);
    quiet.at(T0 + M1 + 1_000);
    await quiet.run();
    expect(new Set(quiet.fake.requests.map((request) => request.type))).toEqual(
      new Set(["candleSnapshot"]),
    );
  });

  it("盘中采样不能动用用户停止预留", async () => {
    const h = harness({ intrabarShare: 58, ordinaryTotal: 58 });
    h.state.replaceWatches("owner-a", [watch()]);
    h.ledger.recordSpend({ at: T0, source: "account", weight: 58 });
    h.at(T0 + 1_000);
    await h.run();
    expect(h.fake.requests).toEqual([]);
  });

  it("那根收盘后接着采样：所有者晚些才报下一根的监视，下一根仍从开盘起收录完整，照常比对", async () => {
    const h = harness({ intrabarShare: 20 });
    const first = watch({ to: T0 + 2 * M1 });
    const other = watch({ deploymentId: "d2", coin: "ETH", to: T0 + 2 * M1, below: "2000" });
    h.state.replaceWatches("owner-a", [first, other]);
    const tick = async (time: number, btc: string) => {
      h.fake.setMids({ BTC: btc, ETH: "3000" });
      h.at(time);
      return h.run();
    };
    for (let time = T0 + 1_000; time < T0 + 3 * M1; time += 6_000) await tick(time, "85000");
    // 第一根已收盘，下一根的监视 3 分钟后才报上来；这期间接着采样，下一根开盘那一分钟跌到 79000。
    await tick(T0 + 3 * M1 + 1_000, "85000");
    const next = { from: T0 + 2 * M1, to: T0 + 4 * M1 + 2 * M1 };
    h.state.replaceWatches("owner-a", [
      { ...first, ...next },
      { ...other, ...next },
    ]);
    await tick(T0 + 3 * M1 + 7_000, "79000");
    await tick(T0 + 4 * M1 + 1_000, "85000");

    expect(h.calls.map((call) => call.request.watches)).toEqual([
      [{ deploymentId: "d1", from: next.from }],
    ]);
    // 采样没断，用不着按 1m 补拉。
    expect(new Set(h.fake.requests.map((request) => request.type))).toEqual(new Set(["allMids"]));
  });

  it("中途才盯上的币（这根开盘以来没采样过）：先按 1m 补一次那根开盘以来的，补上了才比", async () => {
    const h = harness({ intrabarShare: 20 });
    h.fake.setMinuteCandles("BTC", series(5, { 1: 79_000 }));
    h.fake.setMids({ BTC: "85000", ETH: "3000" });
    h.state.replaceWatches("owner-a", [
      watch(),
      watch({ deploymentId: "d2", coin: "ETH", below: "2000" }),
    ]);
    h.fake.setMinuteCandles("ETH", [minute(T0, 3_000)]);
    h.at(T0 + 4 * M1 + 1_000);
    await h.run();

    expect(
      h.fake.requests.map((request) => [request.type, request.coin, request.interval]),
    ).toEqual([
      ["allMids", null, null],
      ["candleSnapshot", "BTC", "1m"],
      ["candleSnapshot", "ETH", "1m"],
    ]);
    expect(h.calls.map((call) => call.request.watches)).toEqual([
      [{ deploymentId: "d1", from: T0 }],
    ]);
  });
});
