import {
  createExecutionContext,
  createScheduledController,
  listDurableObjectIds,
  runInDurableObject,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

import { createChunkedArchive, createSqliteCollectorRepository } from "@sigla/strategy/server";
import { RECORDED_HL_END, recordedCandles, recordedFunding } from "@sigla/strategy/testing";

import type { Env } from "./bindings";
import worker from "./index";
import type { AnalyticsSqlPort } from "./platform/alerts";
import { r2ChunkBucket } from "./platform/marketArchive";

// 行情归档（SIGLA-1871）：Cron → 采集 DO（workerd）→ HL 预录替身 → R2；可回测区间 API；回测读 R2 里的真实归档。
// HL `/info` 由 vitest.config.ts 的 outboundService 回放 mainnet 预录（BTC / XTEN，至 2026-11-01 02:00），测试不打真网。

const OWNER = "a".repeat(43);
const ORIGIN = "https://strategy.testnet.sigla.pro";
const CRON = "*/15 * * * *";
const OCT_29 = Date.UTC(2026, 9, 29);
const H1 = 3_600_000;

async function call(token: string | null, method: string, path: string, body?: unknown) {
  const headers = new Headers();
  if (token !== null) headers.set("Authorization", `Bearer ${token}`);
  if (body !== undefined) headers.set("Content-Type", "application/json");
  const response = await exports.default.fetch(
    new Request(`${ORIGIN}/v1${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
  return { status: response.status, json: (await response.json()) as Record<string, unknown> };
}

/** 生成的 `Cloudflare.Env` 里 SERVER 是裸 `Service`，Worker 的 `Env` 把它换成了 RPC 契约（bindings.ts）——运行时是同一个对象。 */
const workerEnv = env as unknown as Env;

async function runCron(scheduledTime: number, cronEnv: Env = workerEnv) {
  const ctx = createExecutionContext();
  await worker.scheduled(createScheduledController({ scheduledTime, cron: CRON }), cronEnv, ctx);
  await waitOnExecutionContext(ctx);
}

/** production 的一轮 Cron，再把采集 DO 到期的任务跑完（alarm 也会自己跑，`drain` 同一时刻只跑一轮）。 */
async function collect(scheduledTime: number) {
  await runCron(scheduledTime);
  const collector = env.ARCHIVE_COLLECTOR.getByName("mainnet");
  for (let wakes = 0; wakes < 10; wakes += 1) {
    const result = await collector.drain();
    if (result.nextWakeAt === null || result.nextWakeAt > Date.now() + 1_000) return collector;
  }
  throw new Error("collector did not settle");
}

describe("行情归档采集", () => {
  it("staging（ARCHIVE_ROLE = reader）：Cron 不唤醒采集 DO，不写桶", async () => {
    await runCron(RECORDED_HL_END, { ...workerEnv, ARCHIVE_ROLE: "reader" });
    expect(await listDurableObjectIds(env.ARCHIVE_COLLECTOR)).toEqual([]);
    expect((await env.MARKET_ARCHIVE.list()).objects).toEqual([]);
  });

  it("production：首轮 Cron 刷新主 DEX perp 列表并回补 K 线（各周期）、资金费与市场参数，按 币种 / 周期 / 月 分块写进 R2", async () => {
    const collector = await collect(RECORDED_HL_END);
    const archive = createChunkedArchive(r2ChunkBucket(env.MARKET_ARCHIVE));
    for (const coin of ["BTC", "XTEN"]) {
      for (const interval of ["15m", "1h", "4h", "1d"] as const) {
        const slice = await archive.candles(coin, interval, 0, RECORDED_HL_END);
        expect(slice.rows, `${coin} ${interval}`).toEqual(recordedCandles(coin, interval));
        expect(slice.revision).toBe(1);
      }
      expect((await archive.funding(coin, 0, RECORDED_HL_END)).rows).toEqual(recordedFunding(coin));
    }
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
    // 已下架的 MATIC 不采。
    expect(await archive.market("MATIC")).toBeNull();
    const keys = (await env.MARKET_ARCHIVE.list({ prefix: "candles/BTC/15m/" })).objects.map(
      (object) => object.key,
    );
    expect(keys).toEqual(["candles/BTC/15m/2026-10.json", "candles/BTC/15m/2026-11.json"]);
    expect(await collector.recentEvents()).toEqual([]);
  });

  it("可回测区间 API：按币种、周期返回归档覆盖范围；没有的币 404，参数不对 400，无会话 401", async () => {
    await collect(RECORDED_HL_END);
    const range = await call(OWNER, "GET", "/archive/range?coin=BTC&interval=4h");
    expect(range.status).toBe(200);
    expect(range.json["range"]).toEqual({
      coin: "BTC",
      interval: "4h",
      from: OCT_29,
      // 最后一根已收盘的 4h 是 10-31 20:00。
      to: Date.UTC(2026, 10, 1),
      funding: {
        from: recordedFunding("BTC")[0]?.time,
        to: (recordedFunding("BTC").at(-1)?.time ?? 0) + 1,
      },
    });
    expect((await call(OWNER, "GET", "/archive/range?coin=ETH&interval=1h")).json).toEqual({
      error: "RANGE_NOT_FOUND",
    });
    expect((await call(OWNER, "GET", "/archive/range?coin=BTC&interval=3m")).status).toBe(400);
    expect((await call(null, "GET", "/archive/range?coin=BTC&interval=4h")).status).toBe(401);
    expect((await call(OWNER, "POST", "/archive/range?coin=BTC&interval=4h")).status).toBe(405);
  });

  it("回测读 R2 里的真实归档：区间末端截到归档末端，记下数据修订号", async () => {
    await collect(RECORDED_HL_END);
    const script = await call(OWNER, "POST", "/scripts", { name: "BTC 1h" });
    const scriptId = (script.json["script"] as { id: string }).id;
    const version = await call(OWNER, "POST", `/scripts/${scriptId}/versions`, {
      templateId: "ema-trend",
    });
    const runConfig = await call(OWNER, "POST", `/scripts/${scriptId}/run-configs`, {
      coin: "BTC",
      interval: "1h",
      leverage: 2,
    });
    const created = await call(OWNER, "POST", "/backtests", {
      versionId: (version.json["version"] as { id: string }).id,
      runConfigId: (runConfig.json["runConfig"] as { id: string }).id,
      from: OCT_29,
      to: Date.UTC(2026, 10, 3),
    });
    expect(created.status).toBe(200);
    expect(created.json["backtest"]).toMatchObject({
      range: { from: OCT_29, to: RECORDED_HL_END },
      dataRevision: 1,
      outcome: { status: "completed" },
    });
    // 截掉的那段之后再采进来，也不会混进这条回测（末端停在当时的最后一根 1h 收盘）。
    expect(RECORDED_HL_END - H1).toBe(recordedCandles("BTC", "1h").at(-1)?.time);
  });
});

describe("告警检查（SIGLA-1886，spec §9）", () => {
  it("每小时第 9 分的 Cron 走告警检查：查 strategy 的 dataset（两段求值结果、当天沙箱 Worker 数）", async () => {
    const queries: string[] = [];
    const sql: AnalyticsSqlPort = {
      query: <T extends Record<string, unknown>>(request: { readonly query: string }) => {
        queries.push(request.query);
        const data = request.query.includes("'evaluation'")
          ? [{ outcome: "ok", n: 3 }]
          : [{ n: 1 }];
        return Promise.resolve({ data: data as unknown as readonly T[] });
      },
    };
    const ctx = createExecutionContext();
    await worker.scheduled(
      createScheduledController({ scheduledTime: RECORDED_HL_END, cron: "9 * * * *" }),
      { ...workerEnv, ARCHIVE_ROLE: "reader", ANALYTICS_SQL: sql },
      ctx,
    );
    await waitOnExecutionContext(ctx);
    expect(queries).toHaveLength(3);
    expect(
      queries.every((query) => query.includes("events.analyticsEngine.sigla_strategy_local")),
    ).toBe(true);
  });

  it("采集健康度：production 角色回落后与对账计数（RPC 可达）", async () => {
    const health = await env.ARCHIVE_COLLECTOR.getByName("mainnet").health(Date.now());
    expect(health).toEqual({
      laggingCoins: expect.any(Number),
      maxLagBars: expect.any(Number),
      maxLagMs: expect.any(Number),
      reconcileMismatches: expect.any(Number),
      // 行情流（SIGLA-2268）：测试不打真网，连不上，记断开时长
      streamDownMs: expect.any(Number),
      predictedFundingFailures: 0,
      assetCtxStalledMs: expect.any(Number),
    });
  });
});

it("production 的 Cron 排历史 premium 回补，R2 原分块与旧修订可复读", async () => {
  const bucket = r2ChunkBucket(env.MARKET_ARCHIVE);
  const first = recordedFunding("BTC")[0]!;
  const key = "funding/BTC/2026-10.json";
  const oldChunk = {
    v: 1,
    coin: "BTC",
    month: "2026-10",
    revision: 1,
    rates: [[first.time, first.rate]],
  };
  await bucket.put(key, oldChunk);
  const collector = env.ARCHIVE_COLLECTOR.getByName("sig194-history");
  await runInDurableObject(collector, (_instance, state) => {
    createSqliteCollectorRepository(state.storage.sql).saveSeries(
      "BTC",
      { kind: "funding" },
      {
        first: first.time,
        last: first.time,
        continuousSince: first.time,
      },
      RECORDED_HL_END,
    );
  });

  await collector.tick(RECORDED_HL_END);
  await collector.drain();

  const archive = createChunkedArchive(bucket);
  expect(await bucket.get(key)).toEqual(oldChunk);
  expect(await archive.funding("BTC", first.time, first.time + 1, { asOfRevision: 1 })).toEqual({
    revision: 1,
    rows: [{ time: first.time, rate: first.rate }],
  });
  const latest = await archive.funding("BTC", first.time, first.time + 1);
  expect(latest.revision).toBeGreaterThan(1);
  expect(latest.rows).toEqual([first]);
});
