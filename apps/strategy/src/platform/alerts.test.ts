import { describe, expect, it } from "vitest";

import { alertQueries, DEFAULT_ALERT_CONFIG, type CollectionHealth } from "@sigla/strategy/server";

import { runStrategyAlerts, type AnalyticsSqlPort } from "./alerts";

// 每小时的告警检查（SIGLA-1886，spec §9）：查 strategy 的 dataset（过去 1 h 与此前 24 h 的求值结果、当天沙箱 Worker 数）+ 采集
// 健康度 → 判定 → 推飞书。

const HEALTHY: CollectionHealth = {
  laggingCoins: 0,
  maxLagBars: 0,
  maxLagMs: 0,
  reconcileMismatches: 0,
  streamDownMs: 0,
  predictedFundingFailures: 0,
};

/** 按查询里的事件名回不同的行。 */
function fakeSql(rows: {
  readonly evaluations: readonly { outcome: string; n: number }[];
  readonly baseline?: readonly { outcome: string; n: number }[];
  readonly workers: number;
}) {
  const queries: string[] = [];
  const sql: AnalyticsSqlPort = {
    query: <T>(request: { readonly query: string }) => {
      queries.push(request.query);
      const data = !request.query.includes("'evaluation'")
        ? [{ n: rows.workers }]
        : request.query.includes("INTERVAL '25' HOUR")
          ? (rows.baseline ?? [])
          : rows.evaluations;
      return Promise.resolve({ data: data as unknown as readonly T[] });
    },
  };
  return { sql, queries };
}

function fakeFeishu(reply: { code: number } = { code: 0 }) {
  const bodies: { msg_type: string; content: { text: string } }[] = [];
  const fetcher = ((_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as (typeof bodies)[number]);
    return Promise.resolve(Response.json(reply));
  }) as typeof fetch;
  return { bodies, fetcher };
}

describe("alertQueries", () => {
  it("只查本 dataset；dataset 名不合法直接拒绝（拼进 SQL 标识符）", () => {
    const queries = alertQueries("sigla_strategy_mainnet");
    expect(queries.evaluations).toContain("events.analyticsEngine.sigla_strategy_mainnet");
    expect(queries.evaluations).toContain("INTERVAL '1' HOUR");
    expect(queries.evaluationBaseline).toContain("INTERVAL '25' HOUR");
    expect(queries.sandboxWorkers).toContain("TODAY()");
    expect(() => alertQueries("x; DROP")).toThrow("invalid metrics dataset name");
  });
});

describe("runStrategyAlerts", () => {
  it("正常：不推飞书", async () => {
    const { sql } = fakeSql({ evaluations: [{ outcome: "ok", n: 400 }], workers: 30 });
    const { bodies, fetcher } = fakeFeishu();
    const outcome = await runStrategyAlerts({
      sql,
      dataset: "sigla_strategy_mainnet",
      config: DEFAULT_ALERT_CONFIG,
      collection: () => Promise.resolve(HEALTHY),
      webhook: { url: "https://open.feishu.cn/hook/x" },
      env: "mainnet",
      fetcher,
    });
    expect(outcome).toEqual({ kind: "clear" });
    expect(bodies).toEqual([]);
  });

  it("命中：失败率按非 ok 合计并和基线比、Worker 数超预算、采集落后，一条飞书消息列出全部（带环境名，只有计数）", async () => {
    const { sql } = fakeSql({
      evaluations: [
        { outcome: "ok", n: 30 },
        { outcome: "script_error", n: 6 },
        { outcome: "platform_error", n: 4 },
      ],
      baseline: [
        { outcome: "ok", n: 950 },
        { outcome: "script_error", n: 50 },
      ],
      workers: 2500,
    });
    const { bodies, fetcher } = fakeFeishu();
    const outcome = await runStrategyAlerts({
      sql,
      dataset: "sigla_strategy_mainnet",
      config: DEFAULT_ALERT_CONFIG,
      collection: () => Promise.resolve({ ...HEALTHY, laggingCoins: 2, maxLagBars: 5 }),
      webhook: { url: "https://open.feishu.cn/hook/x" },
      env: "mainnet",
      fetcher,
    });
    expect(outcome).toMatchObject({
      kind: "alerted",
      alerts: [
        { kind: "collection_lagging" },
        {
          kind: "evaluation_failures",
          lastHour: { failed: 10, total: 40 },
          baseline: { failed: 50, total: 1000 },
        },
        { kind: "sandbox_workers_over_budget", count: 2500 },
      ],
    });
    expect(bodies).toHaveLength(1);
    const text = bodies[0]!.content.text;
    expect(text).toContain("[Sigla Strategy mainnet]");
    expect(text).toContain("10/40（此前 24 h 50/1000）");
    expect(text).toContain("2500");
  });

  it("行情流断开超过一根 15m（SIGLA-2268）：推一条，写明期间 15m 回退 REST", async () => {
    const { sql } = fakeSql({ evaluations: [{ outcome: "ok", n: 400 }], workers: 30 });
    const { bodies, fetcher } = fakeFeishu();
    const outcome = await runStrategyAlerts({
      sql,
      dataset: "sigla_strategy_mainnet",
      config: DEFAULT_ALERT_CONFIG,
      collection: () => Promise.resolve({ ...HEALTHY, streamDownMs: 42 * 60_000 }),
      webhook: { url: "https://open.feishu.cn/hook/x" },
      env: "mainnet",
      fetcher,
    });
    expect(outcome).toMatchObject({
      kind: "alerted",
      alerts: [{ kind: "stream_down", downMinutes: 42 }],
    });
    expect(bodies[0]!.content.text).toContain(
      "行情 WebSocket 过去 1 h 最长断开 42 分钟：期间 15m 采集回退 REST",
    );
  });

  it("没录 webhook：只判定不投递；不采集的环境不问采集健康度", async () => {
    const { sql } = fakeSql({ evaluations: [{ outcome: "script_error", n: 50 }], workers: 0 });
    const outcome = await runStrategyAlerts({
      sql,
      dataset: "sigla_strategy_testnet",
      config: DEFAULT_ALERT_CONFIG,
      collection: () => Promise.resolve(null),
      webhook: undefined,
      env: "testnet",
    });
    expect(outcome).toEqual({
      kind: "breached",
      alerts: [
        {
          kind: "evaluation_failures",
          lastHour: { failed: 50, total: 50 },
          baseline: { failed: 0, total: 0 },
        },
      ],
    });
  });

  it("飞书业务错误（HTTP 200 但 code ≠ 0）：抛出，交给 cron 记日志", async () => {
    const { sql } = fakeSql({ evaluations: [], workers: 9999 });
    const { fetcher } = fakeFeishu({ code: 19021 });
    await expect(
      runStrategyAlerts({
        sql,
        dataset: "sigla_strategy_mainnet",
        config: DEFAULT_ALERT_CONFIG,
        collection: () => Promise.resolve(HEALTHY),
        webhook: { url: "https://open.feishu.cn/hook/x" },
        env: "mainnet",
        fetcher,
      }),
    ).rejects.toThrow("feishu webhook rejected");
  });
});
