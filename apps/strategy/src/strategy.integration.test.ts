import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import {
  DAILY_BACKTEST_QUOTA,
  DSL_VERSION,
  ENGINE_VERSION,
  OFFICIAL_TEMPLATES,
  type OfficialTemplateListing,
} from "@sigla/strategy/server";
import {
  GOLDEN_TEMPLATE_BACKTESTS,
  SAMPLE_ARCHIVE_RANGE,
  SAMPLE_CHUNKS,
} from "@sigla/strategy/testing";

// 最小回测闭环（SIGLA-1869）：保存版本 → 回测官方模板 → 报告，全程走 HTTP + 真 StrategyOwner DO（workerd）；脚本在
// 真 Dynamic Workers 沙箱里执行（SIGLA-1870）。
// 会话验证由 tests/fakeServer.js 顶替 apps/server 的 SessionRpc；出站网络只有 HL 预录替身，其余 599（vitest.config.ts）。
// 回测读 R2 行情归档（SIGLA-1871）：用例前把样例分块（BTC 4h + 资金费，2025 Q1）原样灌进本地 R2。

beforeEach(async () => {
  for (const [key, value] of SAMPLE_CHUNKS) {
    await env.MARKET_ARCHIVE.put(key, JSON.stringify(value));
  }
});

const OWNER_A = "a".repeat(43);
const OWNER_B = "b".repeat(43);
const SERVER_DOWN = "d".repeat(43);
const ORIGIN = "https://strategy.testnet.sigla.pro";

/** 响应体里用到的顶层字段（错误体 `{ error, detail? }` 与各端点的数据键）。 */
interface ResponseBody {
  readonly error?: string;
  readonly detail?: string;
  readonly script?: unknown;
  readonly scripts?: unknown;
  readonly version?: unknown;
  readonly versions?: unknown;
  readonly runConfig?: unknown;
  readonly backtest?: unknown;
  readonly reused?: boolean;
  readonly details?: unknown;
  readonly templates?: unknown;
  readonly issues?: unknown;
}

async function call(
  token: string | null,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; headers: Headers; json: ResponseBody }> {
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
  return {
    status: response.status,
    headers: response.headers,
    json: (await response.json()) as ResponseBody,
  };
}

interface Created {
  readonly scriptId: string;
  readonly versionId: string;
  readonly runConfigId: string;
}

async function setUp(token: string, templateId = "rsi-reversion"): Promise<Created> {
  const script = await call(token, "POST", "/scripts", { name: "BTC RSI dip" });
  expect(script.status).toBe(201);
  const scriptId = (script.json.script as { id: string }).id;
  const version = await call(token, "POST", `/scripts/${scriptId}/versions`, { templateId });
  expect(version.status).toBe(201);
  const runConfig = await call(token, "POST", `/scripts/${scriptId}/run-configs`, {
    coin: "BTC",
    interval: "4h",
    leverage: 2,
  });
  expect(runConfig.status).toBe(201);
  return {
    scriptId,
    versionId: (version.json.version as { id: string }).id,
    runConfigId: (runConfig.json.runConfig as { id: string }).id,
  };
}

describe("策略改名", () => {
  it("与创建共用名称校验，成功返回改名后的脚本", async () => {
    const created = await call(OWNER_A, "POST", "/scripts", { name: "Before" });
    const script = created.json.script as { id: string };
    const path = `/scripts/${script.id}`;
    for (const name of ["  ", "x".repeat(81)]) {
      const invalid = await call(OWNER_A, "PATCH", path, { name });
      expect(invalid.status).toBe(400);
      expect(invalid.json).toEqual({
        error: "VALIDATION_ERROR",
        detail: expect.stringMatching(/^name:/),
      });
    }
    const renamed = await call(OWNER_A, "PATCH", path, { name: "  After  " });
    expect(renamed.status).toBe(200);
    expect(renamed.json).toEqual({ script: { ...script, name: "After" } });
    expect((await call(OWNER_A, "GET", path)).json.script).toEqual(renamed.json.script);
    const foreign = await call(OWNER_B, "PATCH", path, { name: "Other" });
    expect([foreign.status, foreign.json]).toEqual([404, { error: "SCRIPT_NOT_FOUND" }]);
  });
});

describe("保存版本 → 回测 → 报告", () => {
  it("回测官方模板：报告在引擎摘要上加样本对比，大块从 R2 原样取，可按 id 读回报告", async () => {
    const { versionId, runConfigId } = await setUp(OWNER_A);
    const { from, to } = SAMPLE_ARCHIVE_RANGE;
    const created = await call(OWNER_A, "POST", "/backtests", {
      versionId,
      runConfigId,
      from,
      to,
    });
    expect(created.status).toBe(200);
    expect(created.json.reused).toBe(false);
    const backtest = created.json.backtest as {
      id: string;
      range: unknown;
      truncated: boolean;
      dataRevision: number;
      engineVersion: string;
      outcome: { status: string; result: Record<string, unknown> };
    };
    // 期望值 = 黄金快照（进程内由同一份转译产物跑出）：脚本在 Dynamic Workers 沙箱里跑，结果必须逐字段一致（SIGLA-1870）。
    const expected = GOLDEN_TEMPLATE_BACKTESTS["rsi-reversion"];
    expect(expected.leverage).toBe(2);
    const { equityCurve, trades, fills, skippedOrders, ...report } = expected.result;
    expect(backtest.outcome).toEqual({
      status: "completed",
      result: {
        ...report,
        sampleComparison: {
          splitAt: Date.UTC(2025, 2, 5),
          inSample: {
            totalReturnPct: "2.6441",
            maxDrawdownPct: "7.1163",
            winRatePct: "80.0000",
            payoffRatio: "0.4497",
            tradeCount: 5,
          },
          outOfSample: {
            totalReturnPct: "1.7037",
            maxDrawdownPct: "3.0377",
            winRatePct: "100.0000",
            payoffRatio: null,
            tradeCount: 1,
          },
          parameterCount: 3,
          warnings: { outOfSampleDegradation: false, tooManyParameters: true },
        },
      },
    });
    expect(backtest).toMatchObject({
      range: { from, to },
      truncated: false,
      dataRevision: 1,
      engineVersion: ENGINE_VERSION,
    });
    expect(await env.BACKTEST_RESULTS.head(`backtests/${backtest.id}.json`)).not.toBeNull();
    const details = await call(OWNER_A, "GET", `/backtests/${backtest.id}/details`);
    expect(details.status).toBe(200);
    expect(details.json.details).toEqual({ equityCurve, trades, fills, skippedOrders });

    const fetched = await call(OWNER_A, "GET", `/backtests/${backtest.id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.json.backtest).toEqual(created.json.backtest);
  });

  it("同样的回测再发：200 + 已有那条（reused）；相对区间在服务端换算并截到可用数据", async () => {
    const { versionId, runConfigId } = await setUp(OWNER_A);
    const { from, to } = SAMPLE_ARCHIVE_RANGE;
    const first = await call(OWNER_A, "POST", "/backtests", { versionId, runConfigId, from, to });
    const again = await call(OWNER_A, "POST", "/backtests", { versionId, runConfigId, from, to });
    expect(again.status).toBe(200);
    expect(again.json.reused).toBe(true);
    expect((again.json.backtest as { id: string }).id).toBe(
      (first.json.backtest as { id: string }).id,
    );

    // 「最近 2 年」：发起时刻（真实时钟）往回 2 年，远超样例归档 → 截到 2025 Q1，和上面是同一个数据段，命中复用；
    // 请求区间与截断标记按这次请求标注。
    const relative = await call(OWNER_A, "POST", "/backtests", {
      versionId,
      runConfigId,
      lookback: { amount: 2, unit: "years" },
    });
    expect(relative.status).toBe(200);
    expect(relative.json.backtest).toMatchObject({
      id: (first.json.backtest as { id: string }).id,
      range: { from, to },
      truncated: true,
    });
    const both = await call(OWNER_A, "POST", "/backtests", {
      versionId,
      runConfigId,
      from,
      to,
      lookback: { amount: 2, unit: "years" },
    });
    expect(both.json).toEqual({
      error: "VALIDATION_ERROR",
      detail: "body: give either from and to, or lookback",
    });
  });

  it("每次保存生成新版本；旧版本不变；改运行配置不产生新版本", async () => {
    const { scriptId, versionId, runConfigId } = await setUp(OWNER_A);
    const second = await call(OWNER_A, "POST", `/scripts/${scriptId}/versions`, {
      templateId: "ema-trend",
    });
    expect(second.json.version).toMatchObject({ number: 2, origin: { templateId: "ema-trend" } });

    const updated = await call(OWNER_A, "PUT", `/run-configs/${runConfigId}`, {
      coin: "BTC",
      interval: "4h",
      leverage: 5,
      params: { "RSI length": 7 },
    });
    expect(updated.status).toBe(200);
    expect(updated.json.runConfig).toMatchObject({ config: { leverage: 5 } });

    const detail = await call(OWNER_A, "GET", `/scripts/${scriptId}`);
    expect((detail.json.versions as { number: number }[]).map((item) => item.number)).toEqual([
      1, 2,
    ]);
    const first = await call(OWNER_A, "GET", `/versions/${versionId}`);
    const rsi = OFFICIAL_TEMPLATES.find((item) => item.id === "rsi-reversion");
    if (rsi?.kind !== "code") throw new Error("missing legacy RSI template");
    expect(first.json.version).toMatchObject({ number: 1, source: rsi.source });
    // 版本没有改写入口（路由层 405），库层也有触发器兜底。
    expect((await call(OWNER_A, "PUT", `/versions/${versionId}`, {})).status).toBe(405);
  });

  it("脚本层面的失败也是一条回测记录：带错误码、原因与出错的 K 线", async () => {
    const { scriptId, versionId } = await setUp(OWNER_A);
    const badConfig = await call(OWNER_A, "POST", `/scripts/${scriptId}/run-configs`, {
      coin: "BTC",
      interval: "4h",
      leverage: 1,
      params: { "RSI lenght": 7 },
    });
    const runConfigId = (badConfig.json.runConfig as { id: string }).id;
    const { from, to } = SAMPLE_ARCHIVE_RANGE;
    const created = await call(OWNER_A, "POST", "/backtests", { versionId, runConfigId, from, to });
    expect(created.status).toBe(200);
    expect(created.json.backtest).toMatchObject({
      engineVersion: ENGINE_VERSION,
      outcome: {
        status: "failed",
        error: { code: "invalid_param", barTime: from },
      },
    });
  });

  it("脚本失败的回测没有大块：/details 404 DETAILS_NOT_FOUND；不存在的回测 404 BACKTEST_NOT_FOUND", async () => {
    const { versionId, runConfigId } = await setUp(OWNER_A);
    const failed = await call(OWNER_A, "POST", "/backtests", {
      versionId,
      runConfigId,
      from: SAMPLE_ARCHIVE_RANGE.to,
      to: SAMPLE_ARCHIVE_RANGE.to + 86_400_000,
    });
    const failedId = (failed.json.backtest as { id: string }).id;
    expect((await call(OWNER_A, "GET", `/backtests/${failedId}/details`)).json).toEqual({
      error: "DETAILS_NOT_FOUND",
    });
    const missing = await call(OWNER_A, "GET", `/backtests/${crypto.randomUUID()}/details`);
    expect(missing).toMatchObject({ status: 404, json: { error: "BACKTEST_NOT_FOUND" } });
  });

  it(`每人每个 UTC 日最多新跑 ${DAILY_BACKTEST_QUOTA} 次：超了 429 + Retry-After；命中复用的照常返回`, async () => {
    const { versionId, runConfigId } = await setUp(OWNER_B);
    const day = 86_400_000;
    let status = 200;
    let runs = 0;
    // 每次换一个起点（数据段不同，都是新跑）；之前的用例可能已用掉一些，跑到 429 为止。
    while (status === 200 && runs <= DAILY_BACKTEST_QUOTA) {
      const from = SAMPLE_ARCHIVE_RANGE.from + runs * 4 * 3_600_000;
      const response = await call(OWNER_B, "POST", "/backtests", {
        versionId,
        runConfigId,
        from,
        to: from + day,
      });
      status = response.status;
      if (status === 429) {
        expect(response.json.error).toBe("BACKTEST_QUOTA_EXCEEDED");
        expect(response.json.detail).toMatch(/resets at \d{4}-\d{2}-\d{2}T00:00:00\.000Z$/);
        expect(Number(response.headers.get("Retry-After"))).toBeGreaterThan(0);
      } else {
        runs += 1;
      }
    }
    expect(status).toBe(429);
    expect(runs).toBeLessThanOrEqual(DAILY_BACKTEST_QUOTA);
    const reused = await call(OWNER_B, "POST", "/backtests", {
      versionId,
      runConfigId,
      from: SAMPLE_ARCHIVE_RANGE.from,
      to: SAMPLE_ARCHIVE_RANGE.from + day,
    });
    expect(reused).toMatchObject({ status: 200, json: { reused: true } });
  });

  it("归档里没有的市场：422 UNKNOWN_MARKET；不存在的版本：404", async () => {
    const { scriptId, versionId } = await setUp(OWNER_A);
    const eth = await call(OWNER_A, "POST", `/scripts/${scriptId}/run-configs`, {
      coin: "ETH",
      interval: "4h",
      leverage: 1,
    });
    const runConfigId = (eth.json.runConfig as { id: string }).id;
    const range = { from: SAMPLE_ARCHIVE_RANGE.from, to: SAMPLE_ARCHIVE_RANGE.to };
    expect(
      (await call(OWNER_A, "POST", "/backtests", { versionId, runConfigId, ...range })).json,
    ).toEqual({ error: "UNKNOWN_MARKET" });
    const missing = await call(OWNER_A, "POST", "/backtests", {
      versionId: crypto.randomUUID(),
      runConfigId,
      ...range,
    });
    expect(missing.status).toBe(404);
  });
});

describe("所有者隔离与会话", () => {
  it("别人的脚本 / 版本 / 回测一律 404", async () => {
    const { scriptId, versionId, runConfigId } = await setUp(OWNER_A);
    const { from, to } = SAMPLE_ARCHIVE_RANGE;
    const backtest = await call(OWNER_A, "POST", "/backtests", {
      versionId,
      runConfigId,
      from,
      to,
    });
    const backtestId = (backtest.json.backtest as { id: string }).id;

    expect((await call(OWNER_B, "GET", `/scripts/${scriptId}`)).status).toBe(404);
    expect((await call(OWNER_B, "GET", `/versions/${versionId}`)).status).toBe(404);
    expect((await call(OWNER_B, "GET", `/run-configs/${runConfigId}`)).status).toBe(404);
    expect((await call(OWNER_B, "GET", `/backtests/${backtestId}`)).status).toBe(404);
    expect(
      (await call(OWNER_B, "POST", `/scripts/${scriptId}/versions`, { templateId: "ema-trend" }))
        .status,
    ).toBe(404);
    const listed = await call(OWNER_B, "GET", "/scripts");
    expect(listed.status).toBe(200);
    expect(
      (listed.json.scripts as { script: { id: string } }[]).some(
        (item) => item.script.id === scriptId,
      ),
    ).toBe(false);
  });

  it("无 / 无效会话 401；server 不可用 503（不伪装成会话无效）", async () => {
    expect(await call(null, "GET", "/scripts")).toMatchObject({
      status: 401,
      json: { error: "SESSION_INVALID" },
    });
    expect((await call("x".repeat(43), "GET", "/scripts")).status).toBe(401);
    expect(await call(SERVER_DOWN, "GET", "/scripts")).toMatchObject({
      status: 503,
      json: { error: "SERVICE_UNAVAILABLE" },
    });
  });

  it("请求体校验失败：400 带出问题字段", async () => {
    const { scriptId } = await setUp(OWNER_A);
    const response = await call(OWNER_A, "POST", `/scripts/${scriptId}/run-configs`, {
      coin: "BTC",
      interval: "3m",
      leverage: 1,
    });
    expect(response.status).toBe(400);
    expect(response.json).toMatchObject({ error: "VALIDATION_ERROR" });
    expect(String(response.json.detail)).toMatch(/^interval: /);
  });

  it("官方模板列表：旧模板保留，结构化模板带定义与相同的参数声明", async () => {
    const response = await call(OWNER_A, "GET", "/templates");
    expect(response.status).toBe(200);
    const templates = response.json.templates as OfficialTemplateListing[];
    expect(templates.map(({ id }) => id)).toEqual([
      "rsi-reversion-structured",
      "ema-trend-structured",
      "channel-breakout-structured",
      "rsi-reversion",
      "ema-trend",
      "channel-breakout",
    ]);
    for (const id of ["rsi-reversion", "ema-trend", "channel-breakout"]) {
      const legacy = templates.find((item) => item.id === id);
      const structuredId = `${id}-structured`;
      const structured = templates.find((item) => item.id === structuredId);
      expect(legacy).toMatchObject({ kind: "code", supersededBy: structuredId });
      expect(legacy).not.toHaveProperty("definition");
      expect(structured).toMatchObject({
        kind: "structured",
        definition: {
          schemaVersion: 1,
          parameters: expect.any(Array),
          observations: expect.any(Array),
          rules: { entryExit: expect.any(Array) },
        },
        params: legacy?.params,
      });
    }
    expect(templates[0]).toMatchObject({
      name: "RSI reversion",
      description: expect.stringContaining("RSI"),
      source: expect.any(String),
      params: [
        { kind: "int", title: "RSI length", defval: 14, minval: 2, maxval: 100 },
        { kind: "float", title: "Oversold level", defval: 30, minval: 1, maxval: 50 },
        { kind: "float", title: "Exit level", defval: 50, minval: 10, maxval: 90 },
      ],
    });
  });
});

describe("官方模板（SIGLA-1885）：不经 AI，按列表建策略脚本、直接回测", () => {
  const legacyIds = Object.keys(
    GOLDEN_TEMPLATE_BACKTESTS,
  ) as (keyof typeof GOLDEN_TEMPLATE_BACKTESTS)[];
  const cases = legacyIds.flatMap(
    (id) =>
      [
        [id, id],
        [`${id}-structured`, id],
      ] as const,
  );

  it.each(cases)("%s：报告在黄金快照的摘要上加样本对比", async (templateId, legacyId) => {
    const listed = await call(OWNER_A, "GET", "/templates");
    const template = (listed.json.templates as OfficialTemplateListing[]).find(
      (item) => item.id === templateId,
    );
    if (template === undefined) throw new Error(`template ${templateId} is not listed`);

    const script = await call(OWNER_A, "POST", "/scripts", {
      name: template.name,
      description: template.description,
    });
    const scriptId = (script.json.script as { id: string }).id;
    const version = await call(OWNER_A, "POST", `/scripts/${scriptId}/versions`, {
      templateId: template.id,
    });
    expect(version.status).toBe(201);
    expect(version.json.version).toMatchObject({
      origin: { kind: "official_template", templateId },
      params: template.params,
    });
    if (template.kind === "structured") {
      expect(version.json.version).toMatchObject({ definition: template.definition });
    } else {
      expect(version.json.version).not.toHaveProperty("definition");
    }

    const golden = GOLDEN_TEMPLATE_BACKTESTS[legacyId];
    const runConfig = await call(OWNER_A, "POST", `/scripts/${scriptId}/run-configs`, {
      coin: "BTC",
      interval: "4h",
      leverage: golden.leverage,
    });
    const { from, to } = SAMPLE_ARCHIVE_RANGE;
    const backtest = await call(OWNER_A, "POST", "/backtests", {
      versionId: (version.json.version as { id: string }).id,
      runConfigId: (runConfig.json.runConfig as { id: string }).id,
      from,
      to,
    });
    expect(backtest.status).toBe(200);
    const { equityCurve, trades, fills, skippedOrders, ...report } = golden.result;
    expect((backtest.json.backtest as { outcome: unknown }).outcome).toEqual({
      status: "completed",
      result: {
        ...report,
        sampleComparison: expect.objectContaining({ parameterCount: template.params.length }),
      },
    });
  });
});

describe("用户写的脚本（SIGLA-1870）：保存时静态校验与转译，回测在沙箱里跑", () => {
  async function saveSource(token: string, scriptId: string, source: string) {
    return call(token, "POST", `/scripts/${scriptId}/versions`, { source });
  }

  it("保存源码：版本里同时有源码与产物、参数声明静态取出；回测照常完成", async () => {
    const { scriptId, runConfigId } = await setUp(OWNER_A);
    const source = [
      'const fast = input.int("Fast", 12, { minval: 1 });',
      'const slow = input.int("Slow", 26);',
      "const a: number = ta.ema(close, fast);",
      "const b: number = ta.ema(close, slow);",
      'if (ta.crossover(a, b)) strategy.entry("long", "long", { reason: "golden cross" });',
      'if (ta.crossunder(a, b)) strategy.close("long", { reason: "death cross" });',
    ].join("\n");
    const saved = await saveSource(OWNER_A, scriptId, source);
    expect(saved.status).toBe(201);
    const version = saved.json.version as { id: string; source: string; compiled: string };
    expect(saved.json.version).toMatchObject({
      source,
      origin: { kind: "user" },
      dslVersion: DSL_VERSION,
      params: [
        { kind: "int", title: "Fast", defval: 12, minval: 1 },
        { kind: "int", title: "Slow", defval: 26 },
      ],
    });
    expect(version.compiled).not.toContain(": number");
    const { from, to } = SAMPLE_ARCHIVE_RANGE;
    const created = await call(OWNER_A, "POST", "/backtests", {
      versionId: version.id,
      runConfigId,
      from,
      to,
    });
    expect(created.status).toBe(200);
    expect(created.json.backtest).toMatchObject({ outcome: { status: "completed" } });
  });

  it("静态校验不过：422 INVALID_SCRIPT，全部问题带行列号，不存版本", async () => {
    const { scriptId } = await setUp(OWNER_A);
    const rejected = await saveSource(
      OWNER_A,
      scriptId,
      'const t = Date.now();\nconst m = import("cloudflare:workers");',
    );
    expect(rejected.status).toBe(422);
    expect(rejected.json).toMatchObject({
      error: "INVALID_SCRIPT",
      detail: expect.stringMatching(/^line 1, column 11: `Date` is not available/),
      issues: [
        { line: 1, column: 11, message: expect.stringContaining("`Date`") },
        { line: 2, column: 11, message: expect.stringContaining("dynamic `import()`") },
      ],
    });
    const detail = await call(OWNER_A, "GET", `/scripts/${scriptId}`);
    expect((detail.json.versions as unknown[]).length).toBe(1);
  });

  it("运行时出错：失败的回测带出错的 K 线与源码行列，供 AI 修改", async () => {
    const { scriptId, runConfigId } = await setUp(OWNER_A);
    const saved = await saveSource(
      OWNER_A,
      scriptId,
      'const rsi = ta.rsi(close, 14);\nif (rsi < 30) {\n  strategy.entry("long", "long", { qty: -1 });\n}',
    );
    const versionId = (saved.json.version as { id: string }).id;
    const { from, to } = SAMPLE_ARCHIVE_RANGE;
    const created = await call(OWNER_A, "POST", "/backtests", { versionId, runConfigId, from, to });
    expect(created.status).toBe(200);
    expect(created.json.backtest).toMatchObject({
      outcome: {
        status: "failed",
        error: {
          code: "invalid_order",
          message: 'strategy.entry("long"): qty must be a positive number',
          location: { line: 3, column: 12 },
        },
      },
    });
  });

  it("源码和模板二选一：都给或都不给 → 400", async () => {
    const { scriptId } = await setUp(OWNER_A);
    const both = await call(OWNER_A, "POST", `/scripts/${scriptId}/versions`, {
      templateId: "rsi-reversion",
      source: "const a = 1;",
    });
    expect(both.status).toBe(400);
    const neither = await call(OWNER_A, "POST", `/scripts/${scriptId}/versions`, {});
    expect(neither.status).toBe(400);
  });
});
