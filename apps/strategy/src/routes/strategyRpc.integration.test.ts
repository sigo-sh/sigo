import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { NO_TRACE } from "@sigla/observability/testing";
import { DSL_VERSION, EQUITY_SAMPLE_POINTS, listOfficialTemplates } from "@sigla/strategy/server";
import { SAMPLE_ARCHIVE_RANGE, SAMPLE_CHUNKS } from "@sigla/strategy/testing";

import { seedSampleArchive, server, START } from "../../tests/testing/deploymentWorld";
import type { Env } from "../bindings";
import { StrategyRpc } from "./strategyRpc";

// 命名 RPC 入口 `StrategyRpc`（SIGLA-1876，ADR-0231 §2）：Bot 的 strategy tool 经 service binding 代所有者调。入口只做
// 入参校验与按所有者分派到 StrategyOwner DO；脚本在真 Dynamic Workers 沙箱里跑，回测读本地 R2 里的样例归档。

beforeEach(async () => {
  for (const [key, value] of SAMPLE_CHUNKS) {
    await env.MARKET_ARCHIVE.put(key, JSON.stringify(value));
  }
});

const RSI_SOURCE = `const length = input.int("RSI length", 14);
const rsi = ta.rsi(close, length);
if (ta.crossunder(rsi, 30)) strategy.entry("dip", "long", { qty: 50, reason: "RSI oversold" });
if (ta.crossover(rsi, 55)) strategy.close("dip", { reason: "RSI recovered" });
`;

const BTC_4H = { coin: "BTC", interval: "4h", leverage: 2 } as const;

/** 生成的 `Cloudflare.Env` 里 SERVER 只是 Fetcher；本 Worker 的 `Env` 把它换成了 RPC 契约（bindings.ts）。 */
function rpc() {
  return new StrategyRpc(createExecutionContext(), env as unknown as Env);
}

/** 每个用例一个新所有者：DO 存储跨用例保留，互不干扰。 */
const newOwner = () => crypto.randomUUID();

it("结构化分钟行情回测报告给出币与来源起始日，开采前取非仍不触发", async () => {
  const { to } = SAMPLE_ARCHIVE_RANGE;
  const hour = to - 3_600_000;
  const minute = to - 60_000;
  const iso = new Date(hour).toISOString().slice(0, 13);
  await env.MARKET_ARCHIVE.put(
    `asset-ctx/BTC/${iso}.json`,
    JSON.stringify({
      v: 1,
      coin: "BTC",
      hour,
      revision: 1,
      samples: [[minute, "42", "100", "100", null, "230.5"]],
    }),
  );
  const owner = newOwner();
  const api = rpc();
  const saved = await api.saveStrategyVersion(
    {
      ownerId: owner,
      request: {
        name: "OI",
        definition: {
          schemaVersion: 1,
          parameters: [{ id: "min", title: "Minimum OI", kind: "int", defval: 40 }],
          observations: [{ id: "oi", kind: "market", field: "openInterest" }],
          rules: {
            entryExit: [
              {
                id: "observe",
                condition: {
                  kind: "not",
                  condition: {
                    kind: "compare",
                    op: "lt",
                    left: { kind: "observation", id: "oi" },
                    right: { kind: "parameter", id: "min" },
                  },
                },
                action: { kind: "notify" },
              },
            ],
          },
        },
      },
    },
    NO_TRACE,
  );
  if (!saved.ok) throw new Error(JSON.stringify(saved));
  const result = await api.runStrategyBacktest(
    {
      ownerId: owner,
      request: {
        versionId: saved.version.id,
        config: BTC_4H,
        from: to - 2 * 14_400_000,
        to,
      },
    },
    NO_TRACE,
  );
  expect(result).toMatchObject({
    ok: true,
    backtest: {
      outcome: {
        status: "completed",
        result: {
          marketObservationCoverage: [{ coin: "BTC", source: "assetCtx", startedAt: minute }],
        },
      },
    },
  });
  if (!result.ok) throw new Error(JSON.stringify(result));
  const details = await env.STRATEGY_OWNER.getByName(owner).backtestDetails(result.backtest.id);
  expect(details).toMatchObject({
    ok: true,
    details: { notifications: [{ kind: "rule_notification", time: to, ruleId: "observe" }] },
  });
});

async function saved(ownerId: string) {
  const result = await rpc().saveStrategyVersion(
    {
      ownerId,
      request: {
        name: "BTC RSI dip",
        source: RSI_SOURCE,
      },
    },
    NO_TRACE,
  );
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result;
}

describe("StrategyRpc", () => {
  it("软删后沿用策略与版本找不到的 RPC 结果", async () => {
    const ownerId = newOwner();
    const { script, version } = await saved(ownerId);
    const api = rpc();
    const input = { ownerId, request: { versionId: version.id, config: BTC_4H } };
    await seedSampleArchive();
    await server.setLastSeen(ownerId, new Date(START).toISOString());
    vi.useFakeTimers({ toFake: ["Date"] });
    let deploymentId: string;
    try {
      vi.setSystemTime(START);
      const started = await api.startPaperDeployment(input, NO_TRACE);
      if (!started.ok) throw new Error(JSON.stringify(started));
      deploymentId = started.deployment.id;
      expect(await api.stopPaperDeployment({ ownerId, deploymentId }, NO_TRACE)).toMatchObject({
        ok: true,
        deployment: { status: "stopped" },
      });
    } finally {
      vi.useRealTimers();
    }
    expect(await env.STRATEGY_OWNER.getByName(ownerId).deleteScript(script.id)).toEqual({
      ok: true,
    });
    expect(await api.listStrategies({ ownerId }, NO_TRACE)).toEqual([]);
    expect(await api.getStrategy({ ownerId, request: { scriptId: script.id } }, NO_TRACE)).toEqual({
      ok: false,
      error: "script_not_found",
    });
    expect(
      await api.saveStrategyVersion(
        { ownerId, request: { scriptId: script.id, source: RSI_SOURCE } },
        NO_TRACE,
      ),
    ).toEqual({ ok: false, error: "script_not_found" });
    const { from, to } = SAMPLE_ARCHIVE_RANGE;
    expect(
      await api.runStrategyBacktest(
        { ownerId, request: { versionId: version.id, config: BTC_4H, from, to } },
        NO_TRACE,
      ),
    ).toEqual({ ok: false, error: "version_not_found" });
    expect(await api.checkPaperDeployment(input, NO_TRACE)).toEqual({
      ok: false,
      error: "version_not_found",
    });
    expect(await api.startPaperDeployment(input, NO_TRACE)).toEqual({
      ok: false,
      error: "version_not_found",
    });
    const liveNotFound = {
      ok: false,
      error: "version_not_found",
      reasons: [{ code: "version_not_found", message: "Strategy version not found" }],
      warnings: [],
    };
    expect(await api.checkLiveDeployment(input, NO_TRACE)).toEqual(liveNotFound);
    expect(
      await api.startLiveDeployment({ ...input, grantId: crypto.randomUUID() }, NO_TRACE),
    ).toEqual(liveNotFound);
    expect(
      await api.updateStrategyObservations({ ownerId, request: { scriptId: script.id } }, NO_TRACE),
    ).toEqual({ ok: false, error: "script_not_found" });
    expect(await api.getPaperDeployment({ ownerId, request: { deploymentId } }, NO_TRACE)).toEqual({
      ok: false,
      error: "deployment_not_found",
    });
  });

  it("guide：返回与本 Worker 校验器同版本的 DSL 指南", async () => {
    const guide = await rpc().guide({}, NO_TRACE);
    expect(guide.dslVersion).toBe(DSL_VERSION);
    expect(guide.text).toContain("strategy.entry(");
  });

  it("存版本 → 回测 → 概览：新建策略连带 v1，回测带策略名、版本号与降采样的权益曲线", async () => {
    const ownerId = newOwner();
    const { script, version } = await saved(ownerId);
    expect(version.number).toBe(1);

    const result = await rpc().runStrategyBacktest(
      {
        ownerId,
        request: {
          versionId: version.id,
          config: BTC_4H,
          from: SAMPLE_ARCHIVE_RANGE.from,
          to: SAMPLE_ARCHIVE_RANGE.to,
        },
      },
      NO_TRACE,
    );
    if (!result.ok) throw new Error(JSON.stringify(result));
    expect(result).toMatchObject({
      reused: false,
      script: { id: script.id, name: "BTC RSI dip" },
      version: { id: version.id, number: 1 },
      backtest: { outcome: { status: "completed" } },
    });
    expect(result.equity).toHaveLength(EQUITY_SAMPLE_POINTS);

    const again = await rpc().runStrategyBacktest(
      {
        ownerId,
        request: {
          versionId: version.id,
          config: BTC_4H,
          from: SAMPLE_ARCHIVE_RANGE.from,
          to: SAMPLE_ARCHIVE_RANGE.to,
        },
      },
      NO_TRACE,
    );
    expect(again).toMatchObject({ ok: true, reused: true, backtest: { id: result.backtest.id } });

    const list = await rpc().listStrategies({ ownerId }, NO_TRACE);
    expect(list).toEqual([expect.objectContaining({ script, versionCount: 1, deployments: [] })]);
    const found = await rpc().getStrategy({ ownerId, request: { scriptId: script.id } }, NO_TRACE);
    if (!found.ok) throw new Error(found.error);
    expect(found.overview.version?.source).toBe(RSI_SOURCE);
    expect(found.overview.recentBacktests.map((backtest) => backtest.id)).toEqual([
      result.backtest.id,
    ]);
    expect(found.overview.runConfigs).toHaveLength(1);
  });

  it("校验不过：返回全部问题与行列号，不建策略", async () => {
    const ownerId = newOwner();
    const result = await rpc().saveStrategyVersion(
      {
        ownerId,
        request: {
          name: "Broken",
          source: "const t = Date.now();",
        },
      },
      NO_TRACE,
    );
    expect(result).toMatchObject({
      ok: false,
      error: "invalid_script",
      issues: [expect.objectContaining({ line: 1, column: 11 })],
    });
    expect(await rpc().listStrategies({ ownerId }, NO_TRACE)).toEqual([]);
  });

  it("Bot 读取旧源码，追加结构化版本后用同一配置与区间回测", async () => {
    const templates = listOfficialTemplates();
    const legacy = templates.find(({ id }) => id === "channel-breakout");
    const structured = templates.find(({ id }) => id === "channel-breakout-structured");
    if (legacy?.kind !== "code" || structured?.kind !== "structured") {
      throw new Error("missing channel breakout templates");
    }
    const ownerId = newOwner();
    const author = { botId: "bot", threadId: "thread" };
    const strategy = rpc();
    const original = await strategy.saveStrategyVersion(
      { ownerId, request: { name: legacy.name, source: legacy.source, bot: author } },
      NO_TRACE,
    );
    if (!original.ok) throw new Error(JSON.stringify(original));
    const scriptId = original.script.id;
    const versionId = original.version.id;
    const before = await strategy.getStrategy(
      { ownerId, request: { scriptId, versionId } },
      NO_TRACE,
    );
    if (!before.ok) throw new Error(before.error);
    expect(before.overview.version).toMatchObject({ id: versionId, source: legacy.source });

    const translated = await strategy.saveStrategyVersion(
      { ownerId, request: { scriptId, definition: structured.definition, bot: author } },
      NO_TRACE,
    );
    if (!translated.ok) throw new Error(JSON.stringify(translated));
    expect(translated.script.id).toBe(scriptId);
    expect(translated.version).toMatchObject({ number: 2, definition: structured.definition });
    const unchanged = await strategy.getStrategy(
      { ownerId, request: { scriptId, versionId } },
      NO_TRACE,
    );
    if (!unchanged.ok) throw new Error(unchanged.error);
    expect(unchanged.overview.version).toEqual(before.overview.version);

    const { from, to } = SAMPLE_ARCHIVE_RANGE;
    const config = { ...BTC_4H, params: { "Stop loss %": 7 } };
    const outcomes = await Promise.all(
      [versionId, translated.version.id].map(async (id) => {
        const run = await strategy.runStrategyBacktest(
          { ownerId, request: { versionId: id, config, from, to } },
          NO_TRACE,
        );
        if (!run.ok || run.backtest.outcome.status !== "completed") {
          throw new Error(JSON.stringify(run));
        }
        return JSON.stringify({ report: run.backtest.outcome.result, equity: run.equity });
      }),
    );
    expect(outcomes[1]).toBe(outcomes[0]);
  });

  it("所有者隔离：别人的策略与版本一律当不存在", async () => {
    const owner = newOwner();
    const stranger = newOwner();
    const { script, version } = await saved(owner);
    expect(
      await rpc().getStrategy({ ownerId: stranger, request: { scriptId: script.id } }, NO_TRACE),
    ).toEqual({
      ok: false,
      error: "script_not_found",
    });
    expect(
      await rpc().getStrategy(
        { ownerId: owner, request: { scriptId: script.id, versionId: crypto.randomUUID() } },
        NO_TRACE,
      ),
    ).toEqual({ ok: false, error: "version_not_found" });
    expect(
      await rpc().runStrategyBacktest(
        {
          ownerId: stranger,
          request: {
            versionId: version.id,
            config: BTC_4H,
            lookback: { amount: 1, unit: "months" },
          },
        },
        NO_TRACE,
      ),
    ).toEqual({ ok: false, error: "version_not_found" });
    expect(
      await rpc().saveStrategyVersion(
        { ownerId: stranger, request: { scriptId: script.id, source: RSI_SOURCE } },
        NO_TRACE,
      ),
    ).toEqual({ ok: false, error: "script_not_found" });
  });

  it("入参不合契约：invalid_request 带第一条问题；所有者 id 不是 UUID 直接拒绝", async () => {
    const ownerId = newOwner();
    expect(
      await rpc().runStrategyBacktest(
        {
          ownerId,
          request: {
            versionId: crypto.randomUUID(),
            config: { ...BTC_4H, interval: "3m" as "4h" },
            lookback: { amount: 1, unit: "months" },
          },
        },
        NO_TRACE,
      ),
    ).toMatchObject({
      ok: false,
      error: "invalid_request",
      message: expect.stringContaining("config.interval"),
    });
    expect(
      await rpc().getStrategy({ ownerId, request: { scriptId: "not-a-uuid" } }, NO_TRACE),
    ).toEqual({
      ok: false,
      error: "script_not_found",
    });
    await expect(rpc().listStrategies({ ownerId: "../other" }, NO_TRACE)).rejects.toThrow(
      "invalid owner id",
    );
  });

  it("宽进（ADR-0319 §4）：bot 先发多带字段（顶层 / 请求 / 运行配置 / 出处里），照常存版本、跑回测，不回 invalid_request", async () => {
    const ownerId = newOwner();
    const save = {
      ownerId,
      traceTag: "from-newer-bot",
      request: {
        name: "BTC RSI dip",
        source: RSI_SOURCE,
        tags: ["dip"],
        bot: { botId: "bot-1", threadId: "thread-1", channel: "telegram" },
      },
    };
    const saved = await rpc().saveStrategyVersion(save, NO_TRACE);
    expect(saved).toMatchObject({ ok: true, version: { number: 1 } });
    if (!saved.ok) throw new Error(JSON.stringify(saved));

    const backtest = {
      ownerId,
      request: {
        versionId: saved.version.id,
        config: { ...BTC_4H, fundingModel: "hourly", costs: { slippageBps: 5, rebateBps: 1 } },
        lookback: { amount: 1, unit: "months", anchor: "now" },
      },
    };
    expect(await rpc().runStrategyBacktest(backtest, NO_TRACE)).toMatchObject({ ok: true });
  });
});
