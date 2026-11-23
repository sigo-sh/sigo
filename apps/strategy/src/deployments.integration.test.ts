import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  afterClose,
  createDeployable,
  H4,
  LAST_WARM_BAR,
  publishCoverage as publish,
  pushesFor,
  call as request,
  seedSampleArchive,
  server,
  START,
  WARM_BARS,
} from "../tests/testing/deploymentWorld";

// 模拟部署（SIGLA-1877，spec §5）：启动 → 手动推进 alarm 跑几根 K 线 → 停止，全程走 HTTP + 真 StrategyOwner DO（workerd）；
// 预热与逐根推进在真 Dynamic Workers 沙箱里执行。行情、假时钟与采集进度见 `tests/testing/deploymentWorld.ts`。

const TOKEN = "a".repeat(43);
/** tests/fakeServer.js 里这个会话的 user_id = StrategyOwner DO 名。 */
const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
/** 第二个会话（独立的所有者 DO）：休眠用例要一个没被别的用例推进过的 DO。 */
const TOKEN_B = "b".repeat(43);
const OWNER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

/** 启动后第一根开多，第三根平掉（state 计数含预热的根数）。 */
const SOURCE = [
  `const warm = ${WARM_BARS};`,
  "const n = (typeof state.n === 'number' ? state.n : 0) + 1;",
  "state.n = n;",
  "if (n === warm + 1) strategy.entry('L', 'long', { qty: 50 });",
  "if (n === warm + 3) strategy.close('L');",
].join("\n");

interface Body {
  readonly error?: string;
  readonly deployment?: {
    readonly id: string;
    readonly versionId: string;
    readonly status: string;
    readonly pauseReason?: string | null;
    readonly cursor: number;
    readonly nextRunAt: number | null;
  };
  readonly resumed?: readonly { readonly id: string; readonly status: string }[];
  readonly account?: { readonly position: unknown; readonly cash: string };
  readonly events?: readonly {
    readonly kind: string;
    readonly time: number;
    readonly seq?: number;
  }[];
  readonly deployments?: readonly {
    readonly deployment: { readonly id: string; readonly status: string };
    readonly account: { readonly position: unknown; readonly equity: string };
  }[];
  readonly nextBefore?: string | null;
  readonly equityCurve?: readonly unknown[];
  readonly failure?: { readonly code: string; readonly location: unknown };
}

function call(method: string, path: string, body?: unknown, token = TOKEN) {
  return request<Body>(method, path, token, body);
}

function setUp(source = SOURCE, token = TOKEN) {
  return createDeployable(source, token);
}

const owner = (name = OWNER) => env.STRATEGY_OWNER.getByName(name);
const alarmOf = () => runInDurableObject(owner(), (_, state) => state.storage.getAlarm());
const deployedCoins = () => env.ARCHIVE_COLLECTOR.getByName("mainnet").deployedCoins();

beforeEach(async () => {
  await seedSampleArchive();
  // 替身默认按它自己的真实时钟答「刚刚用过」；DO 的时钟拨到了 2031，先对齐，免得被判 30 天没打开 App。
  await server.setLastSeen(OWNER, new Date(START).toISOString());
  await server.setLastSeen(OWNER_B, new Date(START).toISOString());
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});

afterEach(() => {
  vi.useRealTimers();
});

it("活跃部署阻止删策略，停止后可删除且保留部署详情与事件", async () => {
  const botId = crypto.randomUUID();
  const saved = await owner().saveScriptVersion({
    name: "deployed",
    description: "",
    source: SOURCE,
    bot: { botId },
  });
  if (!saved.ok) throw new Error(saved.error);
  const { id: scriptId } = saved.script;
  const { id: versionId } = saved.version;
  const scriptPath = `/scripts/${scriptId}`;
  const config = { coin: "BTC", interval: "4h", leverage: 1 };
  const configured = await request<{ runConfig: { id: string } }>(
    "POST",
    `${scriptPath}/run-configs`,
    TOKEN,
    config,
  );
  expect(configured.status).toBe(201);
  const { id: runConfigId } = configured.json.runConfig;
  const botScripts = () =>
    request<{ scripts: { script: { id: string } }[] }>("GET", `/scripts?botId=${botId}`, TOKEN);
  expect((await botScripts()).json.scripts.map(({ script }) => script.id)).toEqual([scriptId]);
  const started = await call("POST", "/deployments", { versionId, runConfigId });
  expect(started.status).toBe(201);
  const deploymentPath = `/deployments/${started.json.deployment?.id}`;
  expect(await call("DELETE", scriptPath)).toEqual({
    status: 409,
    json: { error: "STRATEGY_HAS_ACTIVE_DEPLOYMENTS" },
  });
  expect((await call("GET", scriptPath)).status).toBe(200);

  expect((await call("POST", `${deploymentPath}/stop`)).status).toBe(200);
  const deleted = await exports.default.fetch(
    new Request(`https://strategy.testnet.sigla.pro/v1${scriptPath}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${TOKEN}` },
    }),
  );
  expect([deleted.status, await deleted.text()]).toEqual([204, ""]);

  expect(await botScripts()).toMatchObject({ status: 200, json: { scripts: [] } });
  const lookback = { amount: 1, unit: "days" };
  await Promise.all([
    call("GET", scriptPath),
    call("PATCH", scriptPath, { name: "Gone" }),
    call("DELETE", scriptPath),
    call("POST", `${scriptPath}/versions`, { source: SOURCE }),
    call("POST", `${scriptPath}/observation-updates`),
    call("GET", `${scriptPath}/backtests`),
    call("POST", `${scriptPath}/run-configs`, config),
    call("PUT", `/run-configs/${runConfigId}`, config),
    call("POST", "/backtests", { versionId, runConfigId, lookback }),
    call("POST", "/backtests", { versionId, config, lookback }),
    call("POST", "/deployments", { versionId, runConfigId }),
    call("POST", "/deployments", { mode: "live", fromDeploymentId: started.json.deployment?.id }),
    call("GET", `/live-start-checks?fromDeploymentId=${started.json.deployment?.id}`),
  ]).then((responses) => {
    for (const response of responses) {
      expect(response).toEqual({ status: 404, json: { error: "SCRIPT_NOT_FOUND" } });
    }
  });
  const historical = await call("GET", deploymentPath);
  expect(historical.status).toBe(200);
  expect(historical.json).toMatchObject({
    deployment: { status: "stopped" },
    scriptName: "deployed",
    versionNumber: 1,
  });
  const events = await call("GET", `${deploymentPath}/events`);
  expect(events.status).toBe(200);
  expect(events.json.events?.length).toBeGreaterThan(0);
});

describe("模拟部署：启动 → alarm 推进 → 停止", () => {
  it("全程走 HTTP + 真 DO + 真沙箱；alarm 挂在下一根收盘后；漏掉的几根一次补跑；发版重启后不漏；停止后撤掉 alarm", async () => {
    const { versionId, runConfigId } = await setUp();
    const started = await call("POST", "/deployments", { versionId, runConfigId });
    expect(started.status).toBe(201);
    const deployment = started.json.deployment;
    if (deployment === undefined) throw new Error("no deployment");
    expect(deployment).toMatchObject({
      status: "running",
      cursor: LAST_WARM_BAR,
      nextRunAt: afterClose(1),
    });
    expect(await alarmOf()).toBe(afterClose(1));
    expect(await deployedCoins()).toEqual(["BTC"]);

    // 采集收录了三根；alarm 晚到（发版重启）：一次补跑三根。
    vi.setSystemTime(afterClose(3));
    await publish(afterClose(3));
    expect(await runDurableObjectAlarm(owner())).toBe(true);
    const view = await call("GET", `/deployments/${deployment.id}`);
    expect(view.status).toBe(200);
    expect(view.json.deployment).toMatchObject({
      cursor: LAST_WARM_BAR + 3 * H4,
      nextRunAt: afterClose(4),
    });
    expect(view.json.events?.map((event) => [event.kind, event.time])).toEqual([
      ["fill", LAST_WARM_BAR + 2 * H4],
    ]);
    expect(view.json.account?.position).toMatchObject({ entryId: "L", direction: "long" });
    const equity = await call("GET", `/deployments/${deployment.id}/equity`);
    expect(equity.json.equityCurve).toHaveLength(3);
    expect(await alarmOf()).toBe(afterClose(4));

    // 发版重启：DO 实例重建，alarm 是持久的，到点照常推进。
    await evictDurableObject(owner());
    vi.setSystemTime(afterClose(4));
    await publish(afterClose(4));
    expect(await runDurableObjectAlarm(owner())).toBe(true);
    const afterRestart = await call("GET", `/deployments/${deployment.id}`);
    expect(afterRestart.json.deployment?.cursor).toBe(LAST_WARM_BAR + 4 * H4);
    expect(afterRestart.json.events?.map((event) => event.kind)).toEqual(["trade", "fill", "fill"]);

    const stopped = await call("POST", `/deployments/${deployment.id}/stop`);
    expect(stopped.status).toBe(200);
    expect(stopped.json.deployment).toMatchObject({ status: "stopped", nextRunAt: null });
    expect(await alarmOf()).toBeNull();
    expect(await deployedCoins()).toEqual([]);
  });

  it("运行表现（SIGLA-2186）：部署统计 / 分布 / 每日盈亏；策略列表与详情带 Live / Paper 分开的汇总", async () => {
    const { scriptId, versionId, runConfigId } = await setUp();
    const started = await call("POST", "/deployments", { versionId, runConfigId });
    const deploymentId = started.json.deployment?.id ?? "";
    vi.setSystemTime(afterClose(4));
    await publish(afterClose(4));
    await runDurableObjectAlarm(owner());

    const performance = await request<{
      readonly performance?: {
        readonly stats: { readonly tradeCount: number; readonly sharpeRatio: string | null };
        readonly distribution: readonly { readonly count: number }[];
        readonly daily: readonly { readonly day: number; readonly pnl: string }[];
      };
    }>("GET", `/deployments/${deploymentId}/performance`, TOKEN);
    expect(performance.status).toBe(200);
    expect(performance.json.performance?.stats).toMatchObject({ tradeCount: 1, sharpeRatio: null });
    expect(performance.json.performance?.distribution.map((bucket) => bucket.count)).toContain(1);
    expect(performance.json.performance?.daily).toHaveLength(1);
    expect(
      (await call("GET", `/deployments/${crypto.randomUUID()}/performance`)).json,
    ).toMatchObject({ error: "DEPLOYMENT_NOT_FOUND" });

    interface Runs {
      readonly live: unknown;
      readonly paper: { readonly deployments: number; readonly capital: string } | null;
    }
    const listed = await request<{
      readonly scripts: readonly {
        readonly script: { readonly id: string };
        readonly performance: Runs;
      }[];
      readonly summary: { readonly activeDeployments: number; readonly paper: unknown };
    }>("GET", "/scripts", TOKEN);
    expect(
      listed.json.scripts.find((item) => item.script.id === scriptId)?.performance,
    ).toMatchObject({
      live: null,
      paper: { deployments: 1, capital: "10000" },
    });
    expect(listed.json.summary.activeDeployments).toBeGreaterThanOrEqual(1);

    await call("POST", `/deployments/${deploymentId}/stop`);
    const detail = await request<{
      readonly performance: Runs;
      readonly deploymentRuns: readonly { readonly deployment: { readonly id: string } }[];
      readonly stoppedDeployments: number;
    }>("GET", `/scripts/${scriptId}`, TOKEN);
    expect(detail.json).toMatchObject({
      performance: { live: null, paper: null },
      deploymentRuns: [{ deployment: { id: deploymentId } }],
      stoppedDeployments: 1,
    });
  });

  it("预热时脚本出错：422 + 出错位置；版本不存在：404；部署不存在：404", async () => {
    const broken = await setUp(
      "const n = close.at(0);\nif (n > 0) {\n  const b: any = null;\n  b.call(n);\n}",
    );
    const failing = await call("POST", "/deployments", {
      versionId: broken.versionId,
      runConfigId: broken.runConfigId,
    });
    expect(failing.status).toBe(422);
    expect(failing.json).toMatchObject({
      error: "SCRIPT_FAILED",
      failure: { code: "runtime_error", location: { line: 4, column: 5 } },
    });
    const { runConfigId } = await setUp();
    const missing = await call("POST", "/deployments", {
      versionId: "00000000-0000-4000-8000-000000000000",
      runConfigId,
    });
    expect(missing).toMatchObject({ status: 404, json: { error: "VERSION_NOT_FOUND" } });
    expect((await call("GET", "/deployments/00000000-0000-4000-8000-000000000000")).status).toBe(
      404,
    );
    expect(
      (await call("POST", "/deployments/00000000-0000-4000-8000-000000000000/stop")).status,
    ).toBe(404);
  });

  it("生命周期：暂停后 alarm 只走账本 → 恢复 → 换版本 → 静音；推送真的投进 Queue（userId = DO 名）", async () => {
    const { scriptId, versionId, runConfigId } = await setUp();
    const started = await call("POST", "/deployments", { versionId, runConfigId });
    const id = started.json.deployment?.id ?? "";
    vi.setSystemTime(afterClose(2));
    await publish(afterClose(2));
    await runDurableObjectAlarm(owner());
    expect(await pushesFor(id, 1)).toMatchObject([
      { kind: "strategy", notice: "opened", userId: OWNER, coin: "BTC", scriptName: "deployed" },
    ]);

    expect(await call("POST", `/deployments/${id}/pause`)).toMatchObject({
      status: 200,
      json: { deployment: { status: "paused", pauseReason: "user" } },
    });
    // 暂停中的第 3 根不求值：脚本在第 3 根收盘发的平仓单没发出去，仓位还在。
    vi.setSystemTime(afterClose(3));
    await publish(afterClose(3));
    await runDurableObjectAlarm(owner());
    const paused = await call("GET", `/deployments/${id}`);
    expect(paused.json.deployment).toMatchObject({
      status: "paused",
      cursor: LAST_WARM_BAR + 3 * H4,
    });
    expect(paused.json.account?.position).not.toBeNull();

    expect(await call("POST", `/deployments/${id}/resume`)).toMatchObject({
      status: 200,
      json: { deployment: { status: "running" } },
    });
    const v2 = await call("POST", `/scripts/${scriptId}/versions`, {
      source: "strategy.close('L', { reason: 'v2' });",
    });
    const v2Id = (v2.json as { version: { id: string } }).version.id;
    expect(await call("POST", `/deployments/${id}/version`, { versionId: v2Id })).toMatchObject({
      status: 200,
      json: { deployment: { versionId: v2Id } },
    });
    expect((await call("POST", `/deployments/${id}/mute`, { muted: true })).status).toBe(200);
    vi.setSystemTime(afterClose(5));
    await publish(afterClose(5));
    await runDurableObjectAlarm(owner());
    const after = await call("GET", `/deployments/${id}`);
    expect(after.json.account?.position).toBeNull();
    expect(after.json.events?.map((event) => event.kind)).toContain("version_switched");
    // 静音：平仓不推，Queue 里这个部署还是只有开仓那一条。
    expect(await pushesFor(id, 1)).toHaveLength(1);

    expect((await call("POST", `/deployments/${id}/version`, { versionId: "nope" })).status).toBe(
      400,
    );
    expect(
      (await call("POST", "/deployments/00000000-0000-4000-8000-000000000000/pause")).status,
    ).toBe(404);
  });

  it("所有者 30 天没打开过 App：alarm 时暂停并推送；一键恢复", async () => {
    const { versionId, runConfigId } = await setUp(SOURCE, TOKEN_B);
    const started = await call("POST", "/deployments", { versionId, runConfigId }, TOKEN_B);
    const id = started.json.deployment?.id ?? "";
    await server.setLastSeen(OWNER_B, new Date(START - 31 * 24 * 60 * 60 * 1000).toISOString());
    vi.setSystemTime(afterClose(1));
    await publish(afterClose(1));
    await runDurableObjectAlarm(owner(OWNER_B));
    expect(
      (await call("GET", `/deployments/${id}`, undefined, TOKEN_B)).json.deployment,
    ).toMatchObject({
      status: "paused",
      pauseReason: "dormant",
    });
    expect(await pushesFor(id, 1)).toMatchObject([{ notice: "paused_dormant", userId: OWNER_B }]);
    const resumed = await call("POST", "/dormant-deployments/resume", undefined, TOKEN_B);
    expect(resumed.status).toBe(200);
    expect(resumed.json.resumed?.map((item) => item.id)).toEqual([id]);
  });
});

describe("部署列表与事件翻页（SIGLA-1976）", () => {
  it("列表新启动的在前、带账户、按状态筛；事件新的在前带编号、按种类筛、游标翻页；别人的 / 不存在的 404", async () => {
    const { versionId, runConfigId } = await setUp();
    const first = (await call("POST", "/deployments", { versionId, runConfigId })).json.deployment;
    const second = (await call("POST", "/deployments", { versionId, runConfigId })).json.deployment;
    if (first === undefined || second === undefined) throw new Error("no deployment");

    vi.setSystemTime(afterClose(4));
    await publish(afterClose(4));
    expect(await runDurableObjectAlarm(owner())).toBe(true);
    expect((await call("POST", `/deployments/${first.id}/stop`)).status).toBe(200);

    const listed = await call("GET", "/deployments?limit=2");
    expect(listed.status).toBe(200);
    expect(listed.json.deployments?.map((item) => item.deployment.id)).toEqual([
      second.id,
      first.id,
    ]);
    // 第 3 根收盘平仓（事件里的 trade）：账户已空仓，权益是平仓后的账本，不再是初始的 10,000。
    expect(listed.json.deployments?.[0]?.account.position).toBeNull();
    expect(listed.json.deployments?.[0]?.account.equity).not.toBe("10000");
    expect(listed.json.nextBefore).toBe(first.id);
    const active = await call("GET", "/deployments?status=active&limit=1");
    expect(active.json.deployments?.map((item) => item.deployment.id)).toEqual([second.id]);
    const stopped = await call("GET", "/deployments?status=stopped&limit=1");
    expect(stopped.json.deployments?.map((item) => item.deployment.id)).toEqual([first.id]);

    const page1 = await call("GET", `/deployments/${second.id}/events?limit=2`);
    expect(page1.status).toBe(200);
    expect(page1.json.events?.map((event) => [event.seq, event.kind])).toEqual([
      [3, "trade"],
      [2, "fill"],
    ]);
    expect(page1.json.nextBefore).toBe("2");
    const page2 = await call("GET", `/deployments/${second.id}/events?limit=2&before=2`);
    expect(page2.json.events?.map((event) => [event.seq, event.kind])).toEqual([[1, "fill"]]);
    expect(page2.json.nextBefore).toBeNull();
    const trades = await call("GET", `/deployments/${second.id}/events?kind=trade&kind=error`);
    expect(trades.json.events?.map((event) => event.kind)).toEqual(["trade"]);

    expect(await call("GET", `/deployments/${second.id}/events?kind=nope`)).toMatchObject({
      status: 400,
      json: { error: "VALIDATION_ERROR" },
    });
    expect((await call("GET", "/deployments?status=paused")).status).toBe(400);
    expect((await call("GET", `/deployments/${crypto.randomUUID()}/events`)).status).toBe(404);
    expect((await call("GET", `/deployments/${second.id}/events`, undefined, TOKEN_B)).status).toBe(
      404,
    );
    expect(
      (await call("GET", "/deployments", undefined, TOKEN_B)).json.deployments?.some(
        (item) => item.deployment.id === second.id,
      ),
    ).toBe(false);
  });
});
