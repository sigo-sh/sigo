import { describe, expect, it, vi } from "vitest";

import { desktopIncidentQuery } from "@sigla/bot/server";

import {
  DESKTOP_INCIDENT_ALERT_KV,
  desktopIncidentAlertText,
  runDesktopIncidentCheck,
} from "./desktopIncidents";
import type { AnalyticsSqlPort } from "./redline";

// 桌面节点事故告警（SIGLA-2260，规格 §9「事故计数 > 0 告警」，ADR-0271 §4）：阈值是 1；同一码 24 h 内只投一次。

const NOW = Date.parse("2026-11-11T00:00:00.000Z");

function setup(
  rows: readonly { code: unknown; count: unknown }[],
  options: { fail?: boolean } = {},
) {
  const store = new Map<string, unknown>();
  // `query` 走一个可变的行数组：同一拍里改行不用再包一层 mock。
  const data = { rows: [...rows] };
  const kv = {
    get: (key: string) => Promise.resolve(store.get(key) ?? null),
    put: (key: string, value: string) => {
      store.set(key, JSON.parse(value) as unknown);
      return Promise.resolve();
    },
  } as unknown as KVNamespace;
  const query = vi.fn((_request: unknown) => Promise.resolve({ data: data.rows }));
  const sql: AnalyticsSqlPort = { query: query as unknown as AnalyticsSqlPort["query"] };
  const setRows = (next: readonly { code: unknown; count: unknown }[]) => {
    data.rows = [...next];
  };
  const fetcher = options.fail
    ? vi.fn(() => Promise.reject(new Error("network")))
    : vi.fn(() => Promise.resolve(new Response('{"code":0}')));
  const webhook = { url: "https://feishu.test/hook" };
  return {
    kv,
    sql,
    query,
    fetcher,
    webhook,
    setRows,
    state: () => store.get(DESKTOP_INCIDENT_ALERT_KV),
  };
}

function run(deps: ReturnType<typeof setup>, webhook: { url: string } | undefined, now = NOW) {
  return runDesktopIncidentCheck({
    sql: deps.sql,
    dataset: "sigla_bot_testnet",
    kv: deps.kv,
    webhook,
    env: "testnet",
    now: () => new Date(now),
    fetcher: deps.fetcher as unknown as typeof fetch,
  });
}

/** 飞书请求体里的正文。 */
function alertText(deps: ReturnType<typeof setup>, call: number): string {
  const init = (deps.fetcher.mock.calls[call] as unknown[])[1] as { body: string };
  return (JSON.parse(init.body) as { content: { text: string } }).content.text;
}

describe("桌面节点事故告警", () => {
  it("SQL 只看最近 15 分钟的 incident 类别，按信号码分组；dataset 名非法直接拒", () => {
    const query = desktopIncidentQuery("sigla_bot_testnet");
    expect(query).toContain("blob1 = 'desktop_telemetry'");
    expect(query).toContain("blob2 = 'incident'");
    expect(query).toContain("INTERVAL '15' MINUTE");
    expect(query).toContain("GROUP BY code");
    expect(() => desktopIncidentQuery("bad name; drop")).toThrow();
  });

  it("没有事故：不投、不写已告警；计数为 0 的行不算", async () => {
    const deps = setup([{ code: "canary_breach", count: 0 }]);
    const outcome = await run(deps, deps.webhook);
    expect(outcome.incidents).toEqual([]);
    expect(deps.fetcher).not.toHaveBeenCalled();
  });

  it("事故计数 > 0：投飞书（正文只有码与计数），并记下已告警", async () => {
    const deps = setup([{ code: "canary_breach", count: "2" }]);
    const outcome = await run(deps, deps.webhook);
    expect(outcome).toEqual({
      incidents: [{ code: "canary_breach", count: 2 }],
      alerted: true,
    });
    const text = alertText(deps, 0);
    expect(text).toContain("canary_breach：过去 15 分钟 2 次");
    expect(text).not.toContain("MacBook");
    expect(deps.state()).toMatchObject({
      v: 1,
      alerted: { canary_breach: "2026-11-11T00:00:00.000Z" },
    });
  });

  it("同一信号码 24 h 内不重复投；过了窗口跨天再响一次（连同新码）", async () => {
    const deps = setup([{ code: "canary_breach", count: 1 }]);
    await run(deps, deps.webhook);
    expect(deps.fetcher).toHaveBeenCalledTimes(1);

    // 20 分钟后：同一码在去重窗口里。
    const again = await run(deps, deps.webhook, NOW + 20 * 60_000);
    expect(again.alerted).toBe(false);
    expect(deps.fetcher).toHaveBeenCalledTimes(1);

    // 第二天（> 24 h）同一码 + 一个新码：两条都投——跨天再响一次是刻意的。
    deps.setRows([
      { code: "canary_breach", count: 1 },
      { code: "safe_storage_tampered", count: 3 },
    ]);
    const next = await run(deps, deps.webhook, NOW + 25 * 60 * 60_000);
    expect(next.alerted).toBe(true);
    expect(deps.fetcher).toHaveBeenCalledTimes(2);
    const text = alertText(deps, 1);
    expect(text).toContain("safe_storage_tampered");
    expect(text).toContain("canary_breach");
  });

  it("投递失败：不记已告警，下一拍重投", async () => {
    const deps = setup([{ code: "approval_signature_invalid", count: 1 }], { fail: true });
    expect((await run(deps, deps.webhook)).alerted).toBe(false);
    // 没记成已告警：下一拍还会重投。
    expect(deps.state()).toMatchObject({ v: 1, alerted: {} });

    const retry = setup([{ code: "approval_signature_invalid", count: 1 }]);
    expect((await run(retry, retry.webhook)).alerted).toBe(true);
  });

  it("没配 webhook：不投递，但照记状态（避免每 5 分钟重复判定）", async () => {
    const deps = setup([{ code: "debug_launch_rejected", count: 1 }]);
    const outcome = await run(deps, undefined);
    expect(outcome.incidents).toHaveLength(1);
    expect(outcome.alerted).toBe(false);
    expect(deps.fetcher).not.toHaveBeenCalled();
    expect(deps.state()).toMatchObject({ v: 1 });
  });

  it("告警正文按环境标题 + 处置提示（零内容）", () => {
    const text = desktopIncidentAlertText("testnet", [{ code: "canary_breach", count: 1 }]);
    expect(text).toContain("[Sigla Bot testnet] 桌面节点安全事故（计数 > 0）");
    expect(text).toContain("canary_breach：过去 15 分钟 1 次");
  });
});
