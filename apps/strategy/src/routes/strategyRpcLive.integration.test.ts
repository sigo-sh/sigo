import { createExecutionContext, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { NO_TRACE } from "@sigla/observability/testing";
import { strategyRpcContract } from "@sigla/strategy/contract";
import { LiveAccountReadBusyError, type DeploymentDeps } from "@sigla/strategy/server";
import {
  FakeLiveAccountReader,
  FakeLiveTradingGateway,
  GOLDEN_TEMPLATE_BACKTESTS,
} from "@sigla/strategy/testing";

import { seedSampleArchive, server, START, WARM_BARS } from "../../tests/testing/deploymentWorld";
import type { Env } from "../bindings";
import { consumeExecutionStrategyEvents } from "./executionEvents";
import { StrategyRpc } from "./strategyRpc";

/** 交易执行环境手机上批 `live_deployment` 审批后发的授权（SIG-90）：strategy 带着它做首笔写。 */
const GRANT = "00000000-0000-4000-8000-0000000000f1";

// `StrategyRpc` 的实盘部署入口（SIGLA-2056，spec §11.7）：Bot 先检查 / 读快照建确认卡（不写任何东西），用户批准后再启动 / 暂停 /
// 停止。启动只认手机（批准确认卡的那一端由 Bot 传进来），恢复与换版本不开给 Bot。所有者 DO 里接上 fake Bot / fake HL 账户。

const SOURCE = [
  `const warm = ${WARM_BARS};`,
  "const n = (typeof state.n === 'number' ? state.n : 0) + 1;",
  "state.n = n;",
].join("\n");

const CONFIG = {
  coin: "BTC",
  interval: "4h",
  leverage: 1,
  initialCapital: "1000",
  costs: { slippageBps: 0, hlFeeRate: "0" },
} as const;

function rpc() {
  return new StrategyRpc(createExecutionContext(), env as unknown as Env);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
});
afterEach(() => vi.useRealTimers());

/** 新所有者：存 v1、接上实盘依赖；`backtested` 时补一条同币同周期的完成回测（实盘启动的前提）。 */
async function liveOwner(backtested = true, accounts = new FakeLiveAccountReader()) {
  const ownerId = crypto.randomUUID();
  await server.setLastSeen(ownerId, new Date(START).toISOString());
  await seedSampleArchive();
  const saved = await rpc().saveStrategyVersion(
    { ownerId, request: { name: "Counting", source: SOURCE } },
    NO_TRACE,
  );
  if (!saved.ok) throw new Error(JSON.stringify(saved));
  const versionId = saved.version.id;
  await runInDurableObject(env.STRATEGY_OWNER.getByName(ownerId), (instance) => {
    const deps = (instance as unknown as { deploymentDeps: DeploymentDeps }).deploymentDeps;
    Object.assign(deps, {
      live: {
        ...deps.live!,
        enabled: true,
        owner: ownerId,
        network: "testnet",
        gateway: new FakeLiveTradingGateway(),
        accounts,
        stopAccounts: accounts,
      },
    });
    if (!backtested) return;
    const runConfig = {
      id: crypto.randomUUID(),
      scriptId: saved.script.id,
      createdAt: START,
      updatedAt: START,
      config: { ...CONFIG, params: {} },
    };
    deps.repository.createRunConfig(runConfig);
    deps.repository.saveBacktest(
      {
        id: crypto.randomUUID(),
        versionId,
        runConfigId: runConfig.id,
        config: runConfig.config,
        requestedRange: { from: 0, to: 1 },
        range: { from: 0, to: 1 },
        truncated: false,
        dataRevision: 1,
        engineVersion: "test",
        createdAt: START,
        outcome: {
          status: "completed",
          result: GOLDEN_TEMPLATE_BACKTESTS["rsi-reversion"].result,
        },
      },
      crypto.randomUUID(),
    );
  });
  return { ownerId, scriptId: saved.script.id, versionId };
}

it("RPC 预检和停止返回带等待秒数的契约错误，暂停无需账户读，启动复用预检读数", async () => {
  const accounts = new FakeLiveAccountReader();
  const { ownerId, versionId } = await liveOwner(true, accounts);
  const input = { ownerId, request: { versionId, config: CONFIG }, grantId: GRANT };
  const read = vi.spyOn(accounts, "read").mockRejectedValueOnce(new LiveAccountReadBusyError(17));
  const checked = await rpc().checkLiveDeployment(input, NO_TRACE);
  expect(strategyRpcContract.methods.checkLiveDeployment.output.parse(checked)).toMatchObject({
    error: "account_unavailable",
    reasons: [{ code: "account_unavailable", retryAfter: 17 }],
  });
  expect(await rpc().checkLiveDeployment(input, NO_TRACE)).toMatchObject({ ok: true });
  read.mockRejectedValue(new LiveAccountReadBusyError(42));
  const started = await rpc().startLiveDeployment(input, NO_TRACE);
  if (!started.ok) throw new Error(JSON.stringify(started));
  expect(read).toHaveBeenCalledTimes(4);

  const target = { ownerId, deploymentId: started.deployment.id };
  vi.spyOn(accounts, "fills").mockRejectedValueOnce(new LiveAccountReadBusyError(35));
  expect(await rpc().pauseLiveDeployment(target, NO_TRACE)).toMatchObject({
    ok: true,
    deployment: { status: "paused" },
  });
  const stop = { ...target, position: "keep" };
  // RPC promise 本身可调用。交给 Vitest 一个函数，避免它把 promise 当第二次 RPC 调用。
  await expect(() => exports.StrategyRpc.stopLiveDeployment(stop, NO_TRACE)).rejects.toMatchObject({
    name: "StrategyRpcAccountReadBusyError",
    code: "ACCOUNT_READ_BUSY",
    retryAfter: 35,
  });
  expect(await exports.StrategyRpc.stopLiveDeployment(stop, NO_TRACE)).toMatchObject({
    ok: true,
    deployment: { status: "stopped" },
  });
});

it("启动前检查：没在同币同周期回测过就不能开实盘，原因带出来；回测过了回快照（回撤上限缺省 30%）与回测样本量（SIGLA-2271，偏少只提示）", async () => {
  const fresh = await liveOwner(false);
  expect(
    await rpc().checkLiveDeployment(
      { ownerId: fresh.ownerId, request: { versionId: fresh.versionId, config: CONFIG } },
      NO_TRACE,
    ),
  ).toMatchObject({
    ok: false,
    error: "backtest_required",
    reasons: [{ code: "backtest_required" }],
  });

  const { ownerId, versionId, scriptId } = await liveOwner();
  expect(
    await rpc().checkLiveDeployment({ ownerId, request: { versionId, config: CONFIG } }, NO_TRACE),
  ).toMatchObject({
    ok: true,
    script: { id: scriptId },
    version: { id: versionId, number: 1 },
    config: { coin: "BTC", interval: "4h", leverage: 1, initialCapital: "1000" },
    maxDrawdownPct: "30",
    warnings: [],
    backtestSample: { days: 0, tradeCount: 6, small: true },
  });
});

it("启动要手机上批的授权：没带 / 形状不对的回 invalid_request；带授权的开出实盘部署（首笔写带 grantId），列表和快照里能看到，暂停、停止也走得通（停止后向执行环境退役）", async () => {
  const { ownerId, versionId } = await liveOwner();
  const request = { versionId, config: CONFIG, maxDrawdownPct: "20" };

  expect(
    await rpc().startLiveDeployment({ ownerId, request, client: "web" }, NO_TRACE),
  ).toMatchObject({
    ok: false,
    error: "invalid_request",
  });
  const started = await rpc().startLiveDeployment({ ownerId, request, grantId: GRANT }, NO_TRACE);
  if (!started.ok) throw new Error(JSON.stringify(started));
  const deploymentId = started.deployment.id;
  expect(started.deployment).toMatchObject({
    mode: "live",
    status: "running",
    maxDrawdownPct: "20",
  });

  const [item] = await rpc().listStrategies({ ownerId }, NO_TRACE);
  expect(item?.deployments).toEqual([]);
  expect(item?.liveDeployments).toMatchObject([{ id: deploymentId, status: "running" }]);
  expect(
    await rpc().getLiveDeployment({ ownerId, request: { deploymentId } }, NO_TRACE),
  ).toMatchObject({
    ok: true,
    preview: { deployment: { id: deploymentId, mode: "live" }, version: { number: 1 } },
  });
  // 模拟部署的入口碰不到实盘部署
  expect(await rpc().getPaperDeployment({ ownerId, request: { deploymentId } }, NO_TRACE)).toEqual({
    ok: false,
    error: "deployment_not_found",
  });

  expect(await rpc().pauseLiveDeployment({ ownerId, deploymentId }, NO_TRACE)).toMatchObject({
    ok: true,
    deployment: { status: "paused", pauseReason: "user" },
  });
  expect(
    await rpc().stopLiveDeployment({ ownerId, deploymentId, position: "keep" }, NO_TRACE),
  ).toMatchObject({
    ok: true,
    deployment: { status: "stopped", stopReason: "user" },
  });
  await runInDurableObject(env.STRATEGY_OWNER.getByName(ownerId), (instance) => {
    const deps = (instance as unknown as { deploymentDeps: DeploymentDeps }).deploymentDeps;
    const gateway = deps.live!.gateway as FakeLiveTradingGateway;
    // 启动那笔带着授权（Bot 路径给的那份，不另向执行环境要）；停止后按部署退役
    expect(gateway.requests[0]?.request.grantId).toBe(GRANT);
    expect(gateway.grants).toEqual([]);
    expect(gateway.retired).toEqual([{ owner: ownerId, deploymentId, grantId: undefined }]);
  });
});

it("实盘入口碰不到模拟部署；id 不合形状按不存在", async () => {
  const { ownerId, versionId } = await liveOwner();
  const paper = await rpc().startPaperDeployment(
    { ownerId, request: { versionId, config: CONFIG } },
    NO_TRACE,
  );
  if (!paper.ok) throw new Error(JSON.stringify(paper));
  const notFound = { ok: false, error: "deployment_not_found" };

  expect(
    await rpc().getLiveDeployment(
      { ownerId, request: { deploymentId: paper.deployment.id } },
      NO_TRACE,
    ),
  ).toEqual(notFound);
  expect(
    await rpc().pauseLiveDeployment({ ownerId, deploymentId: paper.deployment.id }, NO_TRACE),
  ).toEqual(notFound);
  expect(
    await rpc().stopLiveDeployment(
      { ownerId, deploymentId: paper.deployment.id, position: "close" },
      NO_TRACE,
    ),
  ).toEqual(notFound);
  expect(await rpc().pauseLiveDeployment({ ownerId, deploymentId: "not-an-id" }, NO_TRACE)).toEqual(
    notFound,
  );
});

/** 一条 kill switch 事件的 Queue 消息替身（信封形状同 `@sigla/durable-work` 的 outbox）。 */
function killSwitchBatch(ownerId: string, engaged: boolean) {
  const acked: string[] = [];
  const retried: string[] = [];
  const message = {
    id: "m1",
    body: {
      id: "e1",
      topic: "execution_strategy_events",
      trace: null,
      payload: { type: "kill_switch.changed", ownerId, engaged, at: new Date().toISOString() },
    },
    ack: () => acked.push("m1"),
    retry: () => retried.push("m1"),
  };
  return { batch: { messages: [message] } as unknown as MessageBatch, acked, retried };
}

it("执行环境拉下 kill switch（kill_switch.changed 事件，SIG-90，取代 SIGLA-2051 的直连通知）：先问执行环境确认确实拉着，再暂停该所有者全部运行中的实盘部署；解除不动", async () => {
  const { ownerId, versionId } = await liveOwner();
  const started = await rpc().startLiveDeployment(
    { ownerId, request: { versionId, config: CONFIG, maxDrawdownPct: "20" }, grantId: GRANT },
    NO_TRACE,
  );
  if (!started.ok) throw new Error(JSON.stringify(started));
  const deploymentId = started.deployment.id;
  const status = async () =>
    (await rpc().getLiveDeployment({ ownerId, request: { deploymentId } }, NO_TRACE)) as {
      preview: { deployment: { status: string; pauseReason?: string } };
    };

  // 事件晚到、所有者已经解除（执行环境答 killSwitch=false）：什么都不做
  const late = killSwitchBatch(ownerId, true);
  await consumeExecutionStrategyEvents(late.batch, env as unknown as Env);
  expect(late.acked).toEqual(["m1"]);
  expect((await status()).preview.deployment.status).toBe("running");

  // 通知晚到、所有者已经解除：什么都不做
  expect(await rpc().killSwitchEngaged({ ownerId }, NO_TRACE)).toEqual({ paused: 0 });
  await runInDurableObject(env.STRATEGY_OWNER.getByName(ownerId), (instance) => {
    const deps = (instance as unknown as { deploymentDeps: DeploymentDeps }).deploymentDeps;
    const gateway = deps.live!.gateway as FakeLiveTradingGateway;
    gateway.state = { ...gateway.state, policy: { ...gateway.state.policy, killSwitch: true } };
  });
  const release = killSwitchBatch(ownerId, false);
  await consumeExecutionStrategyEvents(release.batch, env as unknown as Env);
  expect(release.acked).toEqual(["m1"]);
  expect((await status()).preview.deployment.status).toBe("running");

  expect(await rpc().killSwitchEngaged({ ownerId }, NO_TRACE)).toEqual({ paused: 1 });
  expect(
    await rpc().getLiveDeployment({ ownerId, request: { deploymentId } }, NO_TRACE),
  ).toMatchObject({
    ok: true,
    preview: { deployment: { status: "paused", pauseReason: "kill_switch" } },
  });
  await expect(rpc().killSwitchEngaged({ ownerId: "not-a-user" }, NO_TRACE)).rejects.toThrow(
    "invalid owner id",
  );
});
