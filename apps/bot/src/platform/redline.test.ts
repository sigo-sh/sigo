import { describe, expect, it, vi } from "vitest";

import { DEFAULT_HL_REDLINE, hlRedlineOf, redlineQueries } from "@sigla/bot/server";

import {
  peakWeights,
  postFeishuText,
  redlineAlertText,
  runRedlineCheck,
  type AnalyticsSqlPort,
} from "./redline";

/** 按 SQL 里的别名分辨两条查询，回给定行。 */
function fakeSql(weightRows: unknown[], rateRows: unknown[]) {
  const queries: string[] = [];
  const sql: AnalyticsSqlPort = {
    query: async <T extends Record<string, unknown>>(request: { query: string }) => {
      queries.push(request.query);
      return { data: (request.query.includes("AS minute") ? weightRows : rateRows) as T[] };
    },
  };
  return { sql, queries };
}

function feishu() {
  const bodies: Record<string, unknown>[] = [];
  const fetcher = vi.fn(async (_url: string, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    return Response.json({ code: 0, msg: "success" });
  });
  return { bodies, fetcher: fetcher as unknown as typeof fetch };
}

describe("redlineQueries", () => {
  it("只读 hl_request；权重按 colo × 分钟、429 按 colo 当日；dataset 名不合法拒绝拼 SQL", () => {
    const { weightPerMinute, rateLimitedToday } = redlineQueries("sigla_bot_testnet");
    expect(weightPerMinute).toContain("FROM events.analyticsEngine.sigla_bot_testnet");
    expect(weightPerMinute).toContain("INTERVAL '1' HOUR");
    expect(weightPerMinute).toContain("blob1 = 'hl_request'");
    expect(rateLimitedToday).toContain("timestamp >= TODAY()");
    expect(rateLimitedToday).toContain("SUM(double3)");
    expect(() => redlineQueries("x; DROP")).toThrow();
  });

  it("peakWeights 取每 colo 的峰值分钟", () => {
    expect(
      peakWeights([
        { colo: "HKG", weight: 10 },
        { colo: "HKG", weight: 30 },
        { colo: "SEA", weight: "5" },
        { colo: "", weight: 1 },
      ]),
    ).toEqual([
      { colo: "HKG", peakWeightPerMin: 30 },
      { colo: "SEA", peakWeightPerMin: 5 },
      { colo: "unknown", peakWeightPerMin: 1 },
    ]);
  });
});

describe("runRedlineCheck", () => {
  it("没越线：不投飞书", async () => {
    const { sql } = fakeSql(
      [{ colo: "HKG", weight: 100 }],
      [{ colo: "HKG", requests: 500, rate_limited: 1 }],
    );
    const hook = feishu();
    const outcome = await runRedlineCheck({
      sql,
      dataset: "sigla_bot_testnet",
      config: DEFAULT_HL_REDLINE,
      webhook: { url: "https://open.feishu.cn/open-apis/bot/v2/hook/x" },
      env: "testnet",
      fetcher: hook.fetcher,
    });
    expect(outcome).toEqual({ kind: "clear" });
    expect(hook.bodies).toHaveLength(0);
  });

  it("压红线（KV 把 HKG 预算调到 2）：投一条文本告警，只有 colo 与计数；带签名时附 timestamp + sign", async () => {
    const { sql } = fakeSql(
      [{ colo: "HKG", minute: "2026-10-25 07:00:00", weight: 24 }],
      [{ colo: "HKG", requests: 200, rate_limited: 3 }],
    );
    const hook = feishu();
    const outcome = await runRedlineCheck({
      sql,
      dataset: "sigla_bot_testnet",
      config: hlRedlineOf({ v: 1, coloBudgetPerMin: { HKG: 2 } }),
      webhook: { url: "https://open.feishu.cn/open-apis/bot/v2/hook/x", secret: "s3cret" },
      env: "testnet",
      fetcher: hook.fetcher,
    });
    expect(outcome).toMatchObject({ kind: "breached", alerted: true });
    expect(hook.bodies).toHaveLength(1);
    const body = hook.bodies[0]!;
    expect(body["msg_type"]).toBe("text");
    expect(body["timestamp"]).toMatch(/^\d+$/);
    expect(body["sign"]).toMatch(/^[A-Za-z0-9+/]+=*$/);
    const text = (body["content"] as { text: string }).text;
    expect(text).toContain("[Sigla Bot testnet] HL 红线触发（2 条）");
    expect(text).toContain("HKG 权重：过去 1 h 峰值 24/min > 红线 1/min（预算 2/min）");
    expect(text).toContain("HKG 429 率：今日 3/200 > 1%");
  });

  it("webhook 没录：只回越线结论不投递", async () => {
    const { sql } = fakeSql([{ colo: "NRT", weight: 9999 }], []);
    const outcome = await runRedlineCheck({
      sql,
      dataset: "sigla_bot_testnet",
      config: DEFAULT_HL_REDLINE,
      webhook: undefined,
      env: "testnet",
    });
    expect(outcome).toMatchObject({ kind: "breached", alerted: false });
  });
});

describe("postFeishuText", () => {
  it("飞书业务错误（HTTP 200 + code ≠ 0）当失败抛出", async () => {
    const fetcher = (async () =>
      Response.json({ code: 19021, msg: "sign match fail" })) as unknown as typeof fetch;
    await expect(postFeishuText({ url: "https://x" }, "hi", fetcher)).rejects.toThrow(/code 19021/);
  });

  it("告警正文模板", () => {
    expect(
      redlineAlertText("mainnet", [
        { kind: "rate_limited", colo: "SIN", requests: 1000, rateLimited: 20, limitRatio: 0.01 },
      ]),
    ).toBe(
      [
        "[Sigla Bot mainnet] HL 红线触发（1 条）",
        "· SIN 429 率：今日 20/1000 > 1%",
        "处置：按 SIGLA-1619 约定评估提前上 FeedHub；阈值在 KV BOT_CONFIG.hlRedline。",
      ].join("\n"),
    );
  });
});
