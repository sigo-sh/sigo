import { describe, expect, it } from "vitest";

import type { RpcContract } from "@sigla/contract-kit";

import type { StrategyRpcContractDescriptor } from "../../contract";
import type { Deployment, DeploymentPreview } from "../../server";
import { strategyRpcClientOf } from "../../testing";
import { StrategyToolService } from "./StrategyToolService";

// 模拟部署管理 tool（SIGLA-1880，ADR-0231 §1）：建确认卡前读 strategy 的检查 / 快照（不写任何东西）→ 意图 + `strategy.deployment`
// 卡；用户批准后执行那份已存的意图。strategy Worker 用假的 RPC 契约顶替（真入口由 apps/strategy 的
// strategyRpcDeployments.integration.test.ts 覆盖）。

const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SCRIPT_ID = "22222222-2222-4222-8222-222222222222";
const VERSION_ID = "44444444-4444-4444-8444-444444444444";
const NEXT_VERSION_ID = "66666666-6666-4666-8666-666666666666";
const DEPLOYMENT_ID = "77777777-7777-4777-8777-777777777777";
const RUN_CONFIG_ID = "55555555-5555-4555-8555-555555555555";
const JAN = Date.UTC(2025, 0, 1);

const SCRIPT = { id: SCRIPT_ID, name: "BTC RSI dip", description: "", createdAt: JAN };
const summary = (id: string, number: number) => ({
  id,
  scriptId: SCRIPT_ID,
  number,
  createdAt: JAN,
  dslVersion: 2,
  origin: { kind: "user" as const },
  params: [],
  provenance: null,
});
const CONFIG = {
  coin: "BTC",
  interval: "4h" as const,
  leverage: 2,
  initialCapital: "10000",
  params: {},
  costs: { slippageBps: 5, hlFeeRate: "0.00045" },
};

const DEPLOYMENT: Deployment = {
  mode: "paper",
  id: DEPLOYMENT_ID,
  scriptId: SCRIPT_ID,
  versionId: VERSION_ID,
  runConfigId: RUN_CONFIG_ID,
  config: { ...CONFIG, initialCapital: "5000" },
  status: "running",
  pauseReason: null,
  stopReason: null,
  startedAt: JAN,
  stoppedAt: null,
  cursor: JAN,
  lastClose: "95000",
  nextRunAt: JAN + 4 * 3_600_000,
  maxDrawdownPct: "25",
  peakEquity: "5200",
  consecutiveErrors: 0,
  muted: false,
  engineVersion: "2026.11.3.1",
  provenance: null,
};

function preview(overrides: Partial<Deployment> = {}, target = false): DeploymentPreview {
  return {
    deployment: { ...DEPLOYMENT, ...overrides },
    script: SCRIPT,
    version: summary(VERSION_ID, 3),
    targetVersion: target ? summary(NEXT_VERSION_ID, 4) : null,
    account: {
      cash: "5000",
      equity: "5123.4",
      fees: { hl: "1", builder: "0.5" },
      funding: "0",
      position: null,
    },
  };
}

/** 假的 strategy Worker：部署相关方法按预设回，记下收到的调用；编写类方法用不到。 */
function fakeStrategy(overrides: Partial<RpcContract<StrategyRpcContractDescriptor>> = {}) {
  const calls: { method: string; ownerId: string; request: unknown }[] = [];
  const unused = () => Promise.reject(new Error("not used here"));
  const impl: RpcContract<StrategyRpcContractDescriptor> = {
    guide: unused,
    listStrategies: unused,
    getStrategy: unused,
    saveStrategyVersion: unused,
    runStrategyBacktest: unused,
    listCustomObservations: unused,
    getCustomObservation: unused,
    saveCustomObservation: unused,
    updateStrategyObservations: unused,
    checkPaperDeployment: async ({ ownerId, request }) => {
      calls.push({ method: "checkPaperDeployment", ownerId, request });
      return { ok: true, script: SCRIPT, version: summary(VERSION_ID, 3), config: CONFIG };
    },
    getPaperDeployment: async ({ ownerId, request }) => {
      calls.push({ method: "getPaperDeployment", ownerId, request });
      return { ok: true, preview: preview({}, request.versionId !== undefined) };
    },
    startPaperDeployment: async ({ ownerId, request }) => {
      calls.push({ method: "startPaperDeployment", ownerId, request });
      return { ok: true, deployment: DEPLOYMENT };
    },
    pausePaperDeployment: async ({ ownerId, deploymentId }) => {
      calls.push({ method: "pausePaperDeployment", ownerId, request: deploymentId });
      return {
        ok: true,
        deployment: { ...DEPLOYMENT, status: "paused", pauseReason: "user" },
      };
    },
    stopPaperDeployment: async ({ ownerId, deploymentId }) => {
      calls.push({ method: "stopPaperDeployment", ownerId, request: deploymentId });
      return {
        ok: true,
        deployment: { ...DEPLOYMENT, status: "stopped", stopReason: "user", nextRunAt: null },
      };
    },
    switchDeploymentVersion: async ({ ownerId, request }) => {
      calls.push({ method: "switchDeploymentVersion", ownerId, request });
      return { ok: true, deployment: { ...DEPLOYMENT, versionId: NEXT_VERSION_ID } };
    },
    checkLiveDeployment: unused,
    getLiveDeployment: unused,
    startLiveDeployment: unused,
    pauseLiveDeployment: unused,
    stopLiveDeployment: unused,
    killSwitchEngaged: unused,
    ...overrides,
  };
  const client = strategyRpcClientOf(impl);
  const unreachable: { tool: string; error: unknown }[] = [];
  return {
    calls,
    unreachable,
    service: new StrategyToolService({
      strategy: () => client,
      onUnreachable: (tool, error) => unreachable.push({ tool, error }),
    }),
  };
}

/** 对话里批准的卡：哪个 Bot、哪段对话（SIGLA-2188）。 */
const BOT = { botId: "b1", threadId: "bot-b1" };
const ctx = { ownerId: OWNER, bot: BOT };

describe("建确认卡前：检查 / 快照 → 意图 + strategy.deployment 卡（不写任何东西）", () => {
  it("启动：运行配置补全默认值进意图；卡带策略名、版本号、市场、模拟资金与回撤上限", async () => {
    const { service, calls } = fakeStrategy();
    const prepared = await service.prepareDeploymentChange(
      "start_paper_deployment",
      {
        versionId: VERSION_ID,
        config: { coin: "BTC", interval: "4h", leverage: 2 },
        maxDrawdownPct: "20",
      },
      ctx,
    );

    expect(prepared).toEqual({
      ok: true,
      intent: { versionId: VERSION_ID, config: CONFIG, maxDrawdownPct: "20" },
      card: {
        kind: "strategy.deployment",
        action: "start",
        mode: "paper",
        position: null,
        confirmOnPhone: false,
        strategyId: SCRIPT_ID,
        strategyName: "BTC RSI dip",
        versionNumber: 3,
        targetVersionNumber: null,
        coin: "BTC",
        interval: "4h",
        leverage: 2,
        capital: "10000",
        maxDrawdownPct: "20",
        deploymentId: null,
        status: null,
        equity: null,
        smallBacktest: null,
      },
    });
    expect(calls).toEqual([
      {
        method: "checkPaperDeployment",
        ownerId: OWNER,
        request: { versionId: VERSION_ID, config: CONFIG, maxDrawdownPct: "20" },
      },
    ]);
  });

  it("启动检查不过：各回结构化错误（不建卡）；入参不合契约不调 strategy Worker", async () => {
    for (const [error, code] of [
      ["version_not_found", "version_not_found"],
      ["unknown_market", "unknown_market"],
      ["leverage_exceeds_market", "leverage_exceeds_market"],
      ["quota_exceeded", "deployment_quota_exceeded"],
    ] as const) {
      const { service } = fakeStrategy({
        checkPaperDeployment: () => Promise.resolve({ ok: false, error }),
      });
      const prepared = await service.prepareDeploymentChange(
        "start_paper_deployment",
        { versionId: VERSION_ID, config: CONFIG },
        ctx,
      );
      expect(prepared).toMatchObject({
        ok: false,
        outcome: { errorCode: code, output: { error: code } },
      });
    }
    const { service, calls } = fakeStrategy();
    expect(
      await service.prepareDeploymentChange(
        "start_paper_deployment",
        { versionId: VERSION_ID },
        ctx,
      ),
    ).toMatchObject({ ok: false, outcome: { errorCode: "invalid_input" } });
    expect(calls).toEqual([]);
  });

  it("暂停 / 停止：卡带部署在跑的版本、状态与此刻权益；停止暂停中的也行", async () => {
    const { service, calls } = fakeStrategy();
    const paused = await service.prepareDeploymentChange(
      "pause_paper_deployment",
      { deploymentId: DEPLOYMENT_ID },
      ctx,
    );
    expect(paused).toEqual({
      ok: true,
      intent: { deploymentId: DEPLOYMENT_ID },
      card: {
        kind: "strategy.deployment",
        action: "pause",
        mode: "paper",
        position: null,
        confirmOnPhone: false,
        strategyId: SCRIPT_ID,
        strategyName: "BTC RSI dip",
        versionNumber: 3,
        targetVersionNumber: null,
        coin: "BTC",
        interval: "4h",
        leverage: 2,
        capital: "5000",
        maxDrawdownPct: "25",
        deploymentId: DEPLOYMENT_ID,
        status: "running",
        equity: "5123.4",
        smallBacktest: null,
      },
    });
    expect(calls).toEqual([
      { method: "getPaperDeployment", ownerId: OWNER, request: { deploymentId: DEPLOYMENT_ID } },
    ]);

    const stoppable = fakeStrategy({
      getPaperDeployment: () =>
        Promise.resolve({
          ok: true,
          preview: preview({ status: "paused", pauseReason: "errors" }),
        }),
    });
    expect(
      await stoppable.service.prepareDeploymentChange(
        "stop_paper_deployment",
        { deploymentId: DEPLOYMENT_ID },
        ctx,
      ),
    ).toMatchObject({ ok: true, card: { action: "stop", status: "paused" } });
  });

  it("状态不允许：暂停已暂停的 / 动已停止的 / 换成同一个版本——都不建卡；部署不存在 → deployment_not_found", async () => {
    const pausedAlready = fakeStrategy({
      getPaperDeployment: () =>
        Promise.resolve({ ok: true, preview: preview({ status: "paused", pauseReason: "user" }) }),
    });
    expect(
      await pausedAlready.service.prepareDeploymentChange(
        "pause_paper_deployment",
        { deploymentId: DEPLOYMENT_ID },
        ctx,
      ),
    ).toMatchObject({ ok: false, outcome: { errorCode: "deployment_already_paused" } });

    const stopped = fakeStrategy({
      getPaperDeployment: () =>
        Promise.resolve({ ok: true, preview: preview({ status: "stopped", stopReason: "user" }) }),
    });
    for (const tool of [
      "pause_paper_deployment",
      "stop_paper_deployment",
      "switch_deployment_version",
    ] as const) {
      expect(
        await stopped.service.prepareDeploymentChange(
          tool,
          {
            deploymentId: DEPLOYMENT_ID,
            ...(tool === "switch_deployment_version" ? { versionId: NEXT_VERSION_ID } : {}),
          },
          ctx,
        ),
      ).toMatchObject({ ok: false, outcome: { errorCode: "deployment_stopped" } });
    }

    const same = fakeStrategy();
    expect(
      await same.service.prepareDeploymentChange(
        "switch_deployment_version",
        { deploymentId: DEPLOYMENT_ID, versionId: VERSION_ID },
        ctx,
      ),
    ).toMatchObject({ ok: false, outcome: { errorCode: "version_already_deployed" } });

    const missing = fakeStrategy({
      getPaperDeployment: () => Promise.resolve({ ok: false, error: "deployment_not_found" }),
    });
    expect(
      await missing.service.prepareDeploymentChange(
        "stop_paper_deployment",
        { deploymentId: DEPLOYMENT_ID },
        ctx,
      ),
    ).toMatchObject({ ok: false, outcome: { errorCode: "deployment_not_found" } });
  });

  it("换版本：带目标版本读快照，卡上 v3 → v4；目标不是这个策略的版本 → version_not_found", async () => {
    const { service, calls } = fakeStrategy();
    expect(
      await service.prepareDeploymentChange(
        "switch_deployment_version",
        { deploymentId: DEPLOYMENT_ID, versionId: NEXT_VERSION_ID },
        ctx,
      ),
    ).toMatchObject({
      ok: true,
      intent: { deploymentId: DEPLOYMENT_ID, versionId: NEXT_VERSION_ID },
      card: { action: "switch_version", versionNumber: 3, targetVersionNumber: 4 },
    });
    expect(calls[0]?.request).toEqual({ deploymentId: DEPLOYMENT_ID, versionId: NEXT_VERSION_ID });

    const foreign = fakeStrategy({
      getPaperDeployment: () => Promise.resolve({ ok: false, error: "version_not_found" }),
    });
    expect(
      await foreign.service.prepareDeploymentChange(
        "switch_deployment_version",
        { deploymentId: DEPLOYMENT_ID, versionId: NEXT_VERSION_ID },
        ctx,
      ),
    ).toMatchObject({ ok: false, outcome: { errorCode: "version_not_found" } });
  });

  it("strategy Worker 不可达 → strategy_unavailable（不建卡，上报给壳记日志）", async () => {
    const boom = new TypeError("binding down");
    const { service, unreachable } = fakeStrategy({
      getPaperDeployment: () => Promise.reject(boom),
    });
    expect(
      await service.prepareDeploymentChange(
        "pause_paper_deployment",
        { deploymentId: DEPLOYMENT_ID },
        ctx,
      ),
    ).toMatchObject({ ok: false, outcome: { errorCode: "strategy_unavailable" } });
    expect(unreachable).toEqual([{ tool: "pause_paper_deployment", error: boom }]);
  });
});

describe("批准后执行那份已存的意图", () => {
  it("归档落后：模拟建卡检查与批准后启动的 RPC 都映射为 no_market_data", async () => {
    const { service, unreachable } = fakeStrategy({
      checkPaperDeployment: () =>
        Promise.resolve({
          ok: false,
          error: "unknown_market",
          coin: CONFIG.coin,
          archiveUnavailable: true,
        }),
      startPaperDeployment: () => Promise.resolve({ ok: false, error: "no_market_data" }),
    });
    const start = { versionId: VERSION_ID, config: CONFIG };
    expect(
      await service.prepareDeploymentChange("start_paper_deployment", start, ctx),
    ).toMatchObject({
      ok: false,
      outcome: {
        errorCode: "no_market_data",
        output: {
          error: "no_market_data",
          message:
            "Recent market data for this coin and interval is unavailable, so nothing changed. Try again later.",
        },
      },
    });
    expect(
      await service.executeDeploymentChange("start_paper_deployment", start, ctx),
    ).toMatchObject({
      ok: false,
      result: { ok: false, error: "no_market_data" },
    });
    expect(unreachable).toEqual([]);
  });

  it("四个动作各转成对应的 RPC；做成了回部署的新状态", async () => {
    const { service, calls } = fakeStrategy();
    const start = { versionId: VERSION_ID, config: CONFIG, maxDrawdownPct: "20" };
    expect(await service.executeDeploymentChange("start_paper_deployment", start, ctx)).toEqual({
      ok: true,
      result: {
        ok: true,
        deployment: { deploymentId: DEPLOYMENT_ID, status: "running", versionId: VERSION_ID },
      },
    });
    const target = { deploymentId: DEPLOYMENT_ID };
    expect(
      await service.executeDeploymentChange("pause_paper_deployment", target, ctx),
    ).toMatchObject({
      ok: true,
      result: { ok: true, deployment: { status: "paused" } },
    });
    expect(
      await service.executeDeploymentChange("stop_paper_deployment", target, ctx),
    ).toMatchObject({
      ok: true,
      result: { ok: true, deployment: { status: "stopped" } },
    });
    expect(
      await service.executeDeploymentChange(
        "switch_deployment_version",
        { deploymentId: DEPLOYMENT_ID, versionId: NEXT_VERSION_ID },
        ctx,
      ),
    ).toMatchObject({ ok: true, result: { ok: true, deployment: { versionId: NEXT_VERSION_ID } } });
    expect(calls).toEqual([
      // 开部署带上出处（SIGLA-2188）；暂停 / 停止 / 换版本没有出处可记，照旧
      { method: "startPaperDeployment", ownerId: OWNER, request: { ...start, bot: BOT } },
      { method: "pausePaperDeployment", ownerId: OWNER, request: DEPLOYMENT_ID },
      { method: "stopPaperDeployment", ownerId: OWNER, request: DEPLOYMENT_ID },
      {
        method: "switchDeploymentVersion",
        ownerId: OWNER,
        request: { deploymentId: DEPLOYMENT_ID, versionId: NEXT_VERSION_ID },
      },
    ]);
  });

  it("没做成：业务错误码进结果；预热时脚本出错带出错位置", async () => {
    const failing = fakeStrategy({
      startPaperDeployment: () =>
        Promise.resolve({
          ok: false,
          error: "script_failed",
          failure: {
            code: "runtime_error",
            message: "boom",
            barTime: JAN,
            location: { line: 4, column: 7 },
          },
        }),
      stopPaperDeployment: () => Promise.resolve({ ok: false, error: "no_price" }),
      pausePaperDeployment: () => Promise.resolve({ ok: false, error: "deployment_stopped" }),
    });
    expect(
      await failing.service.executeDeploymentChange(
        "start_paper_deployment",
        { versionId: VERSION_ID, config: CONFIG },
        ctx,
      ),
    ).toEqual({
      ok: false,
      result: expect.objectContaining({
        ok: false,
        error: "script_failed",
        failure: { code: "runtime_error", line: 4, column: 7 },
      }),
    });
    expect(
      await failing.service.executeDeploymentChange(
        "stop_paper_deployment",
        { deploymentId: DEPLOYMENT_ID },
        ctx,
      ),
    ).toMatchObject({ ok: false, result: { ok: false, error: "no_price" } });
    expect(
      await failing.service.executeDeploymentChange(
        "pause_paper_deployment",
        { deploymentId: DEPLOYMENT_ID },
        ctx,
      ),
    ).toMatchObject({ ok: false, result: { ok: false, error: "deployment_stopped" } });
  });

  it("strategy Worker 不可达 → strategy_unavailable；存的意图坏了 → invalid_input，不调 strategy Worker", async () => {
    const down = fakeStrategy({
      stopPaperDeployment: () => Promise.reject(new TypeError("binding down")),
    });
    expect(
      await down.service.executeDeploymentChange(
        "stop_paper_deployment",
        { deploymentId: DEPLOYMENT_ID },
        ctx,
      ),
    ).toMatchObject({ ok: false, result: { ok: false, error: "strategy_unavailable" } });

    const { service, calls } = fakeStrategy();
    expect(
      await service.executeDeploymentChange("stop_paper_deployment", { deploymentId: 1 }, ctx),
    ).toMatchObject({ ok: false, result: { ok: false, error: "invalid_input" } });
    expect(calls).toEqual([]);
  });
});
