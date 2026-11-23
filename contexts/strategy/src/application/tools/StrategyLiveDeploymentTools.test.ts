import { describe, expect, it } from "vitest";

import type { RpcContract } from "@sigla/contract-kit";

import type { StrategyRpcContractDescriptor } from "../../contract";
import type { Deployment, DeploymentPreview } from "../../server";
import { strategyRpcClientOf } from "../../testing";
import { StrategyToolService } from "./StrategyToolService";

// 实盘部署管理 tool（SIGLA-2056，spec §11.7）：同模拟，建确认卡前读 strategy 的检查 / 快照（不写任何东西），用户批准后执行；
// 开实盘只能在手机上批准（批准端由审批带进来，strategy 再核一遍）。strategy Worker 用假的 RPC 契约顶替（真入口由 apps/strategy
// 的 strategyRpcLive.integration.test.ts 覆盖）。

const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SCRIPT_ID = "22222222-2222-4222-8222-222222222222";
const VERSION_ID = "44444444-4444-4444-8444-444444444444";
const DEPLOYMENT_ID = "88888888-8888-4888-8888-888888888888";
const JAN = Date.UTC(2025, 0, 1);

const SCRIPT = { id: SCRIPT_ID, name: "BTC RSI dip", description: "", createdAt: JAN };
const VERSION = {
  id: VERSION_ID,
  scriptId: SCRIPT_ID,
  number: 3,
  createdAt: JAN,
  dslVersion: 2,
  origin: { kind: "user" as const },
  params: [],
  provenance: null,
};
const CONFIG = {
  coin: "BTC",
  interval: "4h" as const,
  leverage: 2,
  initialCapital: "1000",
  params: {},
  costs: { slippageBps: 5, hlFeeRate: "0.00045" },
};

const LIVE: Deployment = {
  mode: "live",
  id: DEPLOYMENT_ID,
  scriptId: SCRIPT_ID,
  versionId: VERSION_ID,
  runConfigId: "55555555-5555-4555-8555-555555555555",
  config: CONFIG,
  status: "running",
  pauseReason: null,
  stopReason: null,
  startedAt: JAN,
  stoppedAt: null,
  cursor: JAN,
  lastClose: "95000",
  nextRunAt: JAN + 4 * 3_600_000,
  maxDrawdownPct: "30",
  peakEquity: "1000",
  consecutiveErrors: 0,
  muted: false,
  engineVersion: "2026.11.3.1",
  provenance: null,
};

function livePreview(overrides: Partial<Deployment> = {}): DeploymentPreview {
  return {
    deployment: { ...LIVE, ...overrides },
    script: SCRIPT,
    version: VERSION,
    targetVersion: null,
    account: {
      cash: "990",
      equity: "1012.5",
      fees: { hl: "0.4", builder: "0" },
      funding: "0",
      position: null,
    },
  };
}

/** 假的 strategy Worker：只实现实盘相关方法与列表，记下收到的调用。 */
function fakeStrategy(overrides: Partial<RpcContract<StrategyRpcContractDescriptor>> = {}) {
  const calls: { method: string; args: unknown[] }[] = [];
  const unused = () => Promise.reject(new Error("not used here"));
  const record =
    <Args extends unknown[], Result>(method: string, result: (...args: Args) => Result) =>
    (...args: Args) => {
      // 末位是 RPC 客户端补的 trace，不记
      calls.push({ method, args: args.slice(0, 1) });
      return Promise.resolve(result(...args));
    };
  const impl: RpcContract<StrategyRpcContractDescriptor> = {
    guide: unused,
    listStrategies: record("listStrategies", () => [
      {
        script: SCRIPT,
        versionCount: 3,
        latestVersion: VERSION,
        deployments: [],
        liveDeployments: [
          {
            id: DEPLOYMENT_ID,
            versionId: VERSION_ID,
            status: "paused" as const,
            pauseReason: "drift" as const,
            startedAt: JAN,
          },
        ],
      },
    ]),
    getStrategy: unused,
    saveStrategyVersion: unused,
    runStrategyBacktest: unused,
    listCustomObservations: unused,
    getCustomObservation: unused,
    saveCustomObservation: unused,
    updateStrategyObservations: unused,
    checkPaperDeployment: unused,
    getPaperDeployment: unused,
    startPaperDeployment: unused,
    pausePaperDeployment: unused,
    stopPaperDeployment: unused,
    switchDeploymentVersion: unused,
    checkLiveDeployment: record("checkLiveDeployment", () => ({
      ok: true as const,
      script: SCRIPT,
      version: VERSION,
      config: CONFIG,
      maxDrawdownPct: "30",
      warnings: [],
      backtestSample: { days: 120, tradeCount: 40, small: false },
    })),
    getLiveDeployment: record("getLiveDeployment", () => ({
      ok: true as const,
      preview: livePreview(),
    })),
    startLiveDeployment: record("startLiveDeployment", () => ({
      ok: true as const,
      deployment: LIVE,
      warnings: [],
    })),
    pauseLiveDeployment: record("pauseLiveDeployment", () => ({
      ok: true as const,
      deployment: { ...LIVE, status: "paused" as const, pauseReason: "user" as const },
    })),
    stopLiveDeployment: record("stopLiveDeployment", () => ({
      ok: true as const,
      deployment: { ...LIVE, status: "stopped" as const, stopReason: "user" as const },
    })),
    killSwitchEngaged: () => Promise.reject(new Error("not used by strategy tools")),
    ...overrides,
  };
  const client = strategyRpcClientOf(impl);
  return { calls, service: new StrategyToolService({ strategy: () => client }) };
}

/** 对话里批准的卡：哪个 Bot、哪段对话（SIGLA-2188）。 */
const BOT = { botId: "b1", threadId: "bot-b1" };
const ctx = { ownerId: OWNER, bot: BOT };

describe("实盘部署的列表与详情（SIGLA-2056）", () => {
  it("list_strategies 带上活跃的实盘部署及其状态、暂停原因", async () => {
    const { service } = fakeStrategy();

    const outcome = await service.run("list_strategies", {}, ctx);

    expect(outcome.output).toMatchObject({
      strategies: [
        {
          strategyId: SCRIPT_ID,
          paperDeployments: [],
          liveDeployments: [
            { deploymentId: DEPLOYMENT_ID, status: "paused", pauseReason: "drift" },
          ],
        },
      ],
    });
  });
});

describe("开实盘：建卡前检查，只能在手机上批准", () => {
  it("检查不过不建卡：回全部原因给模型", async () => {
    const reasons = [
      { code: "backtest_required" as const, message: "Backtest first" },
      { code: "kill_switch" as const, message: "Turn off Stop bot trading" },
    ];
    const { service } = fakeStrategy({
      checkLiveDeployment: () =>
        Promise.resolve({ ok: false, error: "backtest_required", reasons, warnings: [] }),
    });

    const prepared = await service.prepareDeploymentChange(
      "start_live_deployment",
      { versionId: VERSION_ID, config: { coin: "BTC", interval: "4h", leverage: 2 } },
      ctx,
    );

    expect(prepared).toMatchObject({
      ok: false,
      outcome: {
        errorCode: "live_start_blocked",
        output: { error: "live_start_blocked", reasons },
      },
    });
  });

  it("检查过了建卡：卡标明实盘、要在手机上确认，带实盘资金与回撤上限（缺省 30%）", async () => {
    const { service, calls } = fakeStrategy();

    const prepared = await service.prepareDeploymentChange(
      "start_live_deployment",
      {
        versionId: VERSION_ID,
        config: { coin: "BTC", interval: "4h", leverage: 2, initialCapital: "1000" },
      },
      ctx,
    );

    expect(prepared).toMatchObject({
      ok: true,
      intent: { versionId: VERSION_ID, config: { coin: "BTC", initialCapital: "1000" } },
      card: {
        kind: "strategy.deployment",
        action: "start",
        mode: "live",
        confirmOnPhone: true,
        strategyName: "BTC RSI dip",
        versionNumber: 3,
        capital: "1000",
        maxDrawdownPct: "30",
        deploymentId: null,
        smallBacktest: null,
      },
    });
    expect(calls.map((call) => call.method)).toEqual(["checkLiveDeployment"]);
  });

  it("所用回测样本偏少（SIGLA-2271）：卡带上天数与笔数，只提示、照样建卡", async () => {
    const { service } = fakeStrategy({
      checkLiveDeployment: () =>
        Promise.resolve({
          ok: true as const,
          script: SCRIPT,
          version: VERSION,
          config: CONFIG,
          maxDrawdownPct: "30",
          warnings: [],
          backtestSample: { days: 49, tradeCount: 6, small: true },
        }),
    });

    const prepared = await service.prepareDeploymentChange(
      "start_live_deployment",
      {
        versionId: VERSION_ID,
        config: { coin: "BTC", interval: "4h", leverage: 2, initialCapital: "1000" },
      },
      ctx,
    );

    expect(prepared).toMatchObject({
      ok: true,
      card: { action: "start", mode: "live", smallBacktest: { days: 49, tradeCount: 6 } },
    });
  });

  it("批准后执行：把手机上批准发的授权带给 strategy；没开成的回原因；没有授权不调 strategy", async () => {
    const GRANT = "00000000-0000-4000-8000-0000000000f1";
    const intent = { versionId: VERSION_ID, config: CONFIG };
    const { service, calls } = fakeStrategy();

    expect(
      await service.executeDeploymentChange("start_live_deployment", intent, {
        ...ctx,
        grantId: GRANT,
      }),
    ).toEqual({
      ok: true,
      result: {
        ok: true,
        deployment: { deploymentId: DEPLOYMENT_ID, status: "running", versionId: VERSION_ID },
      },
    });
    expect(calls[0]?.args).toEqual([
      { ownerId: OWNER, request: { ...intent, bot: BOT }, grantId: GRANT },
    ]);

    const reasons = [{ code: "kill_switch" as const, message: "Kill switch is engaged" }];
    const { service: refused } = fakeStrategy({
      startLiveDeployment: () =>
        Promise.resolve({ ok: false, error: "kill_switch", reasons, warnings: [] }),
    });
    expect(
      await refused.executeDeploymentChange("start_live_deployment", intent, {
        ...ctx,
        grantId: GRANT,
      }),
    ).toMatchObject({ ok: false, result: { ok: false, error: "live_start_blocked", reasons } });

    const { service: none, calls: noCalls } = fakeStrategy();
    expect(await none.executeDeploymentChange("start_live_deployment", intent, ctx)).toMatchObject({
      ok: false,
      result: { ok: false, error: "invalid_input" },
    });
    expect(noCalls).toEqual([]);
  });

  it("Routine 建的卡（SIGLA-2188）：开部署只带 botId", async () => {
    const intent = { versionId: VERSION_ID, config: CONFIG };
    const { service, calls } = fakeStrategy();
    await service.executeDeploymentChange("start_live_deployment", intent, {
      ownerId: OWNER,
      bot: { botId: "b1", threadId: null },
      grantId: "00000000-0000-4000-8000-0000000000f1",
    });
    expect(calls[0]?.args).toEqual([
      {
        ownerId: OWNER,
        request: { ...intent, bot: { botId: "b1" } },
        grantId: "00000000-0000-4000-8000-0000000000f1",
      },
    ]);
  });
});

describe("暂停、停止实盘部署：建卡 → 批准后执行", () => {
  it("停止缺省平仓：意图带 position，卡标明实盘与平仓，带建卡那一刻的状态与权益", async () => {
    const { service } = fakeStrategy();

    const prepared = await service.prepareDeploymentChange(
      "stop_live_deployment",
      { deploymentId: DEPLOYMENT_ID },
      ctx,
    );

    expect(prepared).toMatchObject({
      ok: true,
      intent: { deploymentId: DEPLOYMENT_ID, position: "close" },
      card: {
        action: "stop",
        mode: "live",
        position: "close",
        confirmOnPhone: false,
        status: "running",
        equity: "1012.5",
        deploymentId: DEPLOYMENT_ID,
        smallBacktest: null,
      },
    });
  });

  it.each([
    ["已经停止的", "stop_live_deployment", { status: "stopped" as const }, "deployment_stopped"],
    [
      "已经暂停的再暂停",
      "pause_live_deployment",
      { status: "paused" as const, pauseReason: "user" as const },
      "deployment_already_paused",
    ],
  ] as const)("%s不建卡", async (_, name, overrides, code) => {
    const { service } = fakeStrategy({
      getLiveDeployment: () => Promise.resolve({ ok: true, preview: livePreview(overrides) }),
    });

    const prepared = await service.prepareDeploymentChange(
      name,
      { deploymentId: DEPLOYMENT_ID },
      ctx,
    );

    expect(prepared).toMatchObject({ ok: false, outcome: { errorCode: code } });
  });

  it("不是实盘部署（或不存在）不建卡", async () => {
    const { service } = fakeStrategy({
      getLiveDeployment: () => Promise.resolve({ ok: false, error: "deployment_not_found" }),
    });

    expect(
      await service.prepareDeploymentChange(
        "pause_live_deployment",
        { deploymentId: DEPLOYMENT_ID },
        ctx,
      ),
    ).toMatchObject({ ok: false, outcome: { errorCode: "deployment_not_found" } });
  });

  it("批准后执行：保留持仓照选项传；平仓没平掉回 close_failed（部署照常运行）", async () => {
    const { service, calls } = fakeStrategy();

    expect(
      await service.executeDeploymentChange(
        "stop_live_deployment",
        { deploymentId: DEPLOYMENT_ID, position: "keep" },
        ctx,
      ),
    ).toMatchObject({ ok: true, result: { ok: true, deployment: { status: "stopped" } } });
    expect(calls[0]).toEqual({
      method: "stopLiveDeployment",
      args: [{ ownerId: OWNER, deploymentId: DEPLOYMENT_ID, position: "keep" }],
    });

    const { service: failing } = fakeStrategy({
      stopLiveDeployment: () => Promise.resolve({ ok: false, error: "close_failed" }),
    });
    expect(
      await failing.executeDeploymentChange(
        "stop_live_deployment",
        { deploymentId: DEPLOYMENT_ID, position: "close" },
        ctx,
      ),
    ).toMatchObject({ ok: false, result: { ok: false, error: "close_failed" } });

    expect(
      await service.executeDeploymentChange(
        "pause_live_deployment",
        { deploymentId: DEPLOYMENT_ID },
        ctx,
      ),
    ).toMatchObject({ ok: true, result: { ok: true, deployment: { status: "paused" } } });
  });
});
