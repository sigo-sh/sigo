import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { DAILY_BACKTEST_QUOTA, MAX_ACTIVE_DEPLOYMENTS } from "@sigla/strategy/server";
import { SAMPLE_ARCHIVE_RANGE, SAMPLE_CHUNKS } from "@sigla/strategy/testing";

import { call } from "../tests/testing/deploymentWorld";

// 页面用的读接口（SIGLA-1976）：策略概览、回测历史、配额，全程走 HTTP + 真 StrategyOwner DO + 真沙箱。部署列表与事件翻页在
// deployments.integration.test.ts（要推进 alarm 造事件）。
// 同一文件内各用例共用 DO 存储：只断言本用例新建的脚本，配额按增量断言。

beforeEach(async () => {
  for (const [key, value] of SAMPLE_CHUNKS) {
    await env.MARKET_ARCHIVE.put(key, JSON.stringify(value));
  }
});

const TOKEN = "a".repeat(43);
const TOKEN_B = "b".repeat(43);
const DAY = 86_400_000;

interface Body {
  readonly error?: string;
  readonly detail?: string;
  readonly script?: { readonly id: string };
  readonly scripts?: readonly { readonly script: { readonly id: string } }[];
  readonly version?: { readonly id: string };
  readonly runConfig?: { readonly id: string };
  readonly backtest?: { readonly id: string };
  readonly backtests?: readonly { readonly id: string }[];
  readonly nextBefore?: string | null;
}

interface Quota {
  readonly backtests: { readonly used: number; readonly limit: number; readonly resetsAt: number };
  readonly deployments: { readonly active: number; readonly limit: number };
}

/** 建脚本 + 官方模板版本 + 运行配置（BTC 4h、2 倍）。 */
async function setUp(templateId = "rsi-reversion") {
  const script = await call<Body>("POST", "/scripts", TOKEN, { name: "BTC RSI dip" });
  const scriptId = script.json.script?.id ?? "";
  const version = await call<Body>("POST", `/scripts/${scriptId}/versions`, TOKEN, { templateId });
  const runConfig = await call<Body>("POST", `/scripts/${scriptId}/run-configs`, TOKEN, {
    coin: "BTC",
    interval: "4h",
    leverage: 2,
  });
  return {
    scriptId,
    versionId: version.json.version?.id ?? "",
    runConfigId: runConfig.json.runConfig?.id ?? "",
  };
}

/** 从样例归档起点往后 `offsetDays` 天起回测一周。 */
async function runBacktest(versionId: string, runConfigId: string, offsetDays: number) {
  const from = SAMPLE_ARCHIVE_RANGE.from + offsetDays * DAY;
  const response = await call<Body>("POST", "/backtests", TOKEN, {
    versionId,
    runConfigId,
    from,
    to: from + 7 * DAY,
  });
  expect([200, 201]).toContain(response.status);
  return response.json.backtest?.id ?? "";
}

const backtestIds = (json: Body) => json.backtests?.map((backtest) => backtest.id);

describe("策略概览与回测历史", () => {
  it("策略列表带版本数 / 最新版本 / 活跃部署；回测历史新的在前、按版本筛、游标翻页", async () => {
    const { scriptId, versionId, runConfigId } = await setUp();
    const b1 = await runBacktest(versionId, runConfigId, 0);
    const b2 = await runBacktest(versionId, runConfigId, 7);
    const ema = await call<Body>("POST", `/scripts/${scriptId}/versions`, TOKEN, {
      templateId: "ema-trend",
    });
    const emaVersionId = ema.json.version?.id ?? "";
    const b3 = await runBacktest(emaVersionId, runConfigId, 0);

    const listed = await call<Body>("GET", "/scripts", TOKEN);
    expect(listed.status).toBe(200);
    expect(listed.json.scripts?.find((item) => item.script.id === scriptId)).toMatchObject({
      script: { name: "BTC RSI dip" },
      versionCount: 2,
      latestVersion: { id: emaVersionId, number: 2 },
      deployments: [],
    });

    const page1 = await call<Body>("GET", `/scripts/${scriptId}/backtests?limit=2`, TOKEN);
    expect(page1.status).toBe(200);
    expect(backtestIds(page1.json)).toEqual([b3, b2]);
    expect(page1.json.nextBefore).toBe(b2);
    const page2 = await call<Body>(
      "GET",
      `/scripts/${scriptId}/backtests?limit=2&before=${b2}`,
      TOKEN,
    );
    expect(backtestIds(page2.json)).toEqual([b1]);
    expect(page2.json.nextBefore).toBeNull();
    const byVersion = await call<Body>(
      "GET",
      `/scripts/${scriptId}/backtests?versionId=${versionId}`,
      TOKEN,
    );
    expect(backtestIds(byVersion.json)).toEqual([b2, b1]);
  });

  it("运行配置直接给内容（SIGLA-1883 回测表单）：同一脚本下按内容复用配置；两种形状都不给 → 400", async () => {
    const { scriptId, versionId } = await setUp();
    const config = {
      coin: "BTC",
      interval: "4h",
      leverage: 2,
      costs: { slippageBps: 5, hlFeeRate: "0.0004" },
    };
    const run = (offsetDays: number) =>
      call<Body>("POST", "/backtests", TOKEN, {
        versionId,
        config,
        from: SAMPLE_ARCHIVE_RANGE.from + offsetDays * DAY,
        to: SAMPLE_ARCHIVE_RANGE.from + (offsetDays + 7) * DAY,
      });
    const first = await run(0);
    const second = await run(7);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const detail = await call<{ runConfigs: readonly unknown[] }>(
      "GET",
      `/scripts/${scriptId}`,
      TOKEN,
    );
    expect(detail.json.runConfigs).toHaveLength(2); // setUp 建的一份 + 按内容新建的一份（第二次复用）
    const bad = await call<Body>("POST", "/backtests", TOKEN, { versionId, from: 0, to: 1 });
    expect(bad.status).toBe(400);
  });

  it("别人的策略 404；版本不属于这个策略 404；查询串不合法 400；只收 GET", async () => {
    const { scriptId } = await setUp();
    expect(await call<Body>("GET", `/scripts/${scriptId}/backtests`, TOKEN_B)).toMatchObject({
      status: 404,
      json: { error: "SCRIPT_NOT_FOUND" },
    });
    expect(
      await call<Body>(
        "GET",
        `/scripts/${scriptId}/backtests?versionId=${crypto.randomUUID()}`,
        TOKEN,
      ),
    ).toMatchObject({ status: 404, json: { error: "VERSION_NOT_FOUND" } });
    expect(await call<Body>("GET", `/scripts/${scriptId}/backtests?limit=0`, TOKEN)).toMatchObject({
      status: 400,
      json: { error: "VALIDATION_ERROR", detail: expect.stringContaining("limit") },
    });
    expect((await call<Body>("GET", `/scripts/${scriptId}/backtests?page=2`, TOKEN)).status).toBe(
      400,
    );
    expect((await call<Body>("POST", `/scripts/${scriptId}/backtests`, TOKEN)).status).toBe(405);
  });
});

describe("配额", () => {
  it("新跑一次 +1、命中复用不变；带上限与下一个 UTC 日的重置时刻；无会话 401，只收 GET", async () => {
    const quota = async () => {
      const response = await call<Quota>("GET", "/quota", TOKEN);
      expect(response.status).toBe(200);
      return response.json;
    };
    const { versionId, runConfigId } = await setUp();
    const before = await quota();
    await runBacktest(versionId, runConfigId, 14);
    const afterNew = await quota();
    await runBacktest(versionId, runConfigId, 14);
    const afterReuse = await quota();

    expect(afterNew.backtests.used).toBe(before.backtests.used + 1);
    expect(afterReuse.backtests.used).toBe(afterNew.backtests.used);
    expect(afterNew.backtests.limit).toBe(DAILY_BACKTEST_QUOTA);
    expect(afterNew.backtests.resetsAt).toBe((Math.floor(Date.now() / DAY) + 1) * DAY);
    expect(afterNew.deployments).toEqual({ active: 0, limit: MAX_ACTIVE_DEPLOYMENTS });
    expect((await call<Body>("POST", "/quota", TOKEN)).status).toBe(405);
    expect((await call<Body>("GET", "/quota", "x".repeat(43))).status).toBe(401);
  });
});
