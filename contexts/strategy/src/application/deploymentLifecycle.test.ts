import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { MAX_ACTIVE_DEPLOYMENTS } from "../domain/deployment/lifecycle";
import { TIMEFRAME_MS } from "../domain/value-objects/timeframe";
import { ENGINE_VERSION, engineChangesSince } from "../domain/value-objects/versions";
import {
  afterClose,
  countingSandbox,
  countingSource,
  createDeploymentHarness,
  H4,
  LAST_WARM_BAR,
  START,
  WARM_BARS,
} from "./__fixtures__/deploymentHarness";
import { deploymentEquity, deploymentView } from "./deployments";
import { createScript } from "./strategyScripts";

// 模拟部署的生命周期（spec §5，SIGLA-1879）：暂停 / 恢复、换版本、回撤上限、连续出错自动暂停、配额、所有者休眠、静音与推送、
// 引擎变更记录。装配见 `__fixtures__/deploymentHarness.ts`。

const DAY = TIMEFRAME_MS["1d"];
const bar = (k: number) => LAST_WARM_BAR + k * H4;

/** 第 k 根的收盘价（从样例归档里读）。 */
async function closeOf(harness: ReturnType<typeof createDeploymentHarness>, k: number) {
  const slice = await harness.deps.archive.candles("BTC", "4h", bar(k), bar(k) + H4);
  const close = slice.rows[0]?.close;
  if (close === undefined) throw new Error(`no bar ${k}`);
  return close;
}

describe("暂停与恢复", () => {
  it("暂停：之后的收盘只走账本（不进沙箱），离场单照常成交；恢复：重新预热后接着求值", async () => {
    const counted = countingSandbox();
    const harness = createDeploymentHarness({ sandbox: counted.sandbox });
    const deployment = await harness.start(
      countingSource("if (n === warm + 2) strategy.exit('SL', 'L', { stop: close.at(0) * 10 });"),
    );
    await harness.advanceTo(afterClose(2));
    expect(deploymentView(harness.deps, deployment.id)?.account.position).not.toBeNull();

    const paused = await harness.runner.pause(deployment.id);
    expect(paused).toMatchObject({
      ok: true,
      deployment: { status: "paused", pauseReason: "user" },
    });
    const stepsBefore = counted.calls.step;
    await harness.advanceTo(afterClose(3));
    const whilePaused = deploymentView(harness.deps, deployment.id);
    expect(counted.calls.step).toBe(stepsBefore);
    expect(whilePaused?.deployment).toMatchObject({ status: "paused", cursor: bar(3) });
    expect(whilePaused?.events[0]).toMatchObject({ kind: "trade", trade: { exitTrigger: "stop" } });
    expect(whilePaused?.account.position).toBeNull();

    const warmupsBefore = counted.calls.warmup;
    const resumed = await harness.runner.resume(deployment.id);
    expect(resumed).toMatchObject({
      ok: true,
      deployment: { status: "running", pauseReason: null },
    });
    expect(counted.calls.warmup).toBe(warmupsBefore + 1);
    await harness.advanceTo(afterClose(4));
    expect(counted.calls.step).toBe(stepsBefore + 1);
    expect(
      deploymentView(harness.deps, deployment.id)?.events.map((event) => event.kind),
    ).toContain("resumed");
  });

  it("暂停时不再开新仓：撤掉限价入场单与待成交的入场单，离场单留着", async () => {
    const harness = createDeploymentHarness();
    const deployment = await harness.start();
    await harness.advanceTo(afterClose(1)); // 第 1 根收盘发出开多（第 2 根开盘才成交）
    await harness.runner.pause(deployment.id);
    await harness.advanceTo(afterClose(2));
    expect(deploymentView(harness.deps, deployment.id)?.account.position).toBeNull();
    expect(deploymentView(harness.deps, deployment.id)?.events.map((event) => event.kind)).toEqual([
      "paused",
    ]);
  });

  it("已停止的不能暂停 / 恢复；不存在 → not found", async () => {
    const harness = createDeploymentHarness();
    const deployment = await harness.start();
    await harness.runner.stop(deployment.id);
    expect(await harness.runner.pause(deployment.id)).toEqual({
      ok: false,
      error: "deployment_stopped",
    });
    expect(await harness.runner.resume(deployment.id)).toEqual({
      ok: false,
      error: "deployment_stopped",
    });
    expect(await harness.runner.pause("nope")).toEqual({
      ok: false,
      error: "deployment_not_found",
    });
  });
});

describe("换版本", () => {
  it("账户、持仓与旧离场单挂载留着，旧意图与 state 清零，下一根起按新版本求值（新版本也先预热）", async () => {
    const harness = createDeploymentHarness();
    const deployment = await harness.start(
      countingSource("if (n === warm + 2) strategy.exit('SL', 'L', { stop: close.at(0) / 2 });"),
    );
    await harness.advanceTo(afterClose(2));
    expect(harness.deps.deployments.snapshot(deployment.id)?.ledger.exits).toHaveLength(1);
    const next = harness.version(
      [
        "const n = (typeof state.n === 'number' ? state.n : 0) + 1;",
        "state.n = n;",
        "strategy.close('L', { reason: 'v2 at ' + n });",
      ].join("\n"),
    );
    const switched = await harness.runner.switchVersion(deployment.id, next);
    expect(switched).toMatchObject({
      ok: true,
      deployment: { versionId: next, status: "running" },
    });
    const snapshot = harness.deps.deployments.snapshot(deployment.id);
    expect(snapshot?.ledger.position).not.toBeNull();
    expect(snapshot?.ledger.exits).toEqual([]);
    expect(snapshot?.ledger.armed).toMatchObject([{ intent: { id: "SL" } }]);
    // 新版本按截至游标（第 2 根）的历史预热：state.n 从头数到 WARM_BARS + 2。
    expect(JSON.parse(snapshot?.signal.state ?? "{}")).toEqual({ n: WARM_BARS + 2 });
    await harness.advanceTo(afterClose(4));
    const trade = deploymentView(harness.deps, deployment.id)?.events.find(
      (event) => event.kind === "trade",
    );
    expect(trade).toMatchObject({ trade: { exitReason: `v2 at ${WARM_BARS + 3}` } });
    expect(harness.deps.deployments.snapshot(deployment.id)?.ledger.armed).toEqual([]);
    expect(
      deploymentView(harness.deps, deployment.id)?.events.find(
        (event) => event.kind === "version_switched",
      ),
    ).toMatchObject({ from: deployment.versionId, to: next });
  });

  it("只能换成同一个脚本的版本", async () => {
    const harness = createDeploymentHarness();
    const deployment = await harness.start();
    const other = createScript(harness.deps, { name: "other", description: "" });
    const foreign = harness.version(countingSource(), other.id);
    expect(await harness.runner.switchVersion(deployment.id, foreign)).toEqual({
      ok: false,
      error: "version_not_found",
    });
  });

  it("新版本预热时出错：不换，带出错位置", async () => {
    const harness = createDeploymentHarness();
    const deployment = await harness.start();
    const broken = harness.version(
      "const n = close.at(0);\nif (n > 0) {\n  const b: any = null;\n  b.call(n);\n}",
    );
    expect(await harness.runner.switchVersion(deployment.id, broken)).toMatchObject({
      ok: false,
      error: "script_failed",
      failure: { location: { line: 4, column: 5 } },
    });
    expect(harness.deps.deployments.get(deployment.id)?.versionId).toBe(deployment.versionId);
  });
});

describe("回撤上限", () => {
  it("收盘权益比启动以来最高权益回撤到上限：按那根收盘价平仓、自动停止，并推送", async () => {
    const harness = createDeploymentHarness();
    const deployment = await harness.start(
      countingSource().replace("if (n === warm + 3) strategy.close('L');", ""),
      { maxDrawdownPct: "2" },
    );
    await harness.advanceTo(afterClose(40));
    const view = deploymentView(harness.deps, deployment.id);
    expect(view?.deployment).toMatchObject({ status: "stopped", stopReason: "drawdown" });
    const stoppedAt = view?.deployment.stoppedAt ?? 0;
    // 判定点：停止前（不含停止那一刻平仓后的那个点）的每个收盘权益都没到上限，触发那根到了。
    const curve = deploymentEquity(harness.deps, deployment.id) ?? [];
    let peak = new BigNumber(10_000);
    const breached = curve.map((point) => {
      peak = BigNumber.max(peak, point.equity);
      return peak.minus(point.equity).div(peak).times(100).gte(2);
    });
    expect(breached.slice(0, -1).every((hit) => !hit)).toBe(true);
    expect(curve.at(-1)?.time).toBe(stoppedAt);
    expect(view?.events[0]).toMatchObject({ kind: "stopped", reason: "drawdown" });
    expect(view?.events[1]).toMatchObject({
      kind: "trade",
      trade: { exitOrderId: "deployment_stop", exitTime: stoppedAt },
    });
    expect(harness.notices.at(-1)).toMatchObject({
      kind: "stopped_drawdown",
      deploymentId: deployment.id,
    });
  });
});

describe("出错", () => {
  it("连续 3 根出错：自动暂停（errors）并推送，之后只走账本", async () => {
    const counted = countingSandbox();
    const harness = createDeploymentHarness({ sandbox: counted.sandbox });
    const deployment = await harness.start(
      countingSource("if (n >= warm + 2) {\n  const b: any = null;\n  b.call(n);\n}"),
    );
    await harness.advanceTo(afterClose(4));
    expect(harness.deps.deployments.get(deployment.id)).toMatchObject({
      status: "paused",
      pauseReason: "errors",
      consecutiveErrors: 3,
    });
    expect(harness.notices.map((notice) => notice.kind)).toEqual([
      "opened",
      "error",
      "error",
      "error",
      "paused_errors",
    ]);
    const steps = counted.calls.step;
    await harness.advanceTo(afterClose(6));
    expect(counted.calls.step).toBe(steps);
  });

  it("出错之间夹着成功的一根：计数清零，不暂停", async () => {
    const harness = createDeploymentHarness();
    const [c2, c4] = [await closeOf(harness, 2), await closeOf(harness, 4)];
    const deployment = await harness.start(
      `const c = close.at(0);\nif (c === ${c2} || c === ${c4}) {\n  const b: any = null;\n  b.call(c);\n}`,
    );
    await harness.advanceTo(afterClose(5));
    expect(harness.deps.deployments.get(deployment.id)).toMatchObject({
      status: "running",
      consecutiveErrors: 0,
    });
    expect(harness.notices.filter((notice) => notice.kind === "error")).toHaveLength(2);
  });
});

describe("配额", () => {
  it(`每人最多 ${MAX_ACTIVE_DEPLOYMENTS} 个活跃部署（运行中 + 暂停中）；停掉一个就能再启动`, async () => {
    const harness = createDeploymentHarness();
    const started = [];
    for (let index = 0; index < MAX_ACTIVE_DEPLOYMENTS; index += 1)
      started.push(await harness.start());
    const versionId = harness.version(countingSource());
    const request = { versionId, runConfigId: harness.runConfigId };
    expect(await harness.runner.start(request)).toEqual({ ok: false, error: "quota_exceeded" });
    const [first, second] = started;
    if (first === undefined || second === undefined) throw new Error("not started");
    await harness.runner.pause(first.id);
    expect(await harness.runner.start(request)).toEqual({ ok: false, error: "quota_exceeded" });
    await harness.runner.stop(second.id);
    expect(await harness.runner.start(request)).toMatchObject({ ok: true });
  });
});

describe("所有者 30 天没打开过 App", () => {
  it("alarm 时把运行中的部署全部暂停（dormant）并推送；一天只查一次；回来后一键恢复", async () => {
    const harness = createDeploymentHarness();
    const a = await harness.start();
    const b = await harness.start();
    harness.owner.lastSeenAt = START - 31 * DAY;
    await harness.advanceTo(afterClose(1));
    expect(harness.deps.deployments.get(a.id)).toMatchObject({
      status: "paused",
      pauseReason: "dormant",
    });
    expect(harness.deps.deployments.get(b.id)).toMatchObject({
      status: "paused",
      pauseReason: "dormant",
    });
    expect(harness.notices.filter((notice) => notice.kind === "paused_dormant")).toHaveLength(2);
    expect(harness.owner.lookups).toBe(1);

    harness.owner.lastSeenAt = afterClose(1);
    const resumed = await harness.runner.resumeDormant();
    expect(resumed.resumed.map((item) => item.id).sort()).toEqual([a.id, b.id].sort());
    await harness.advanceTo(afterClose(2));
    expect(harness.owner.lookups).toBe(1);
    expect(harness.deps.deployments.get(a.id)?.status).toBe("running");
  });

  it("查不到最近活跃时间（server 不可用）不暂停；29 天不暂停", async () => {
    const harness = createDeploymentHarness();
    const deployment = await harness.start();
    harness.owner.lastSeenAt = null;
    await harness.advanceTo(afterClose(1));
    expect(harness.deps.deployments.get(deployment.id)?.status).toBe("running");
    // 查不到不算查过：下一次 alarm 再查（server 抖一下不会跳过一整天）。
    await harness.advanceTo(afterClose(2));
    expect(harness.owner.lookups).toBe(2);
    harness.owner.lastSeenAt = afterClose(7) - 29 * DAY;
    await harness.advanceTo(afterClose(7));
    expect(harness.deps.deployments.get(deployment.id)?.status).toBe("running");
  });
});

describe("推送与静音", () => {
  it("开仓、平仓各推一条：带部署、脚本名、币种与事件时刻", async () => {
    const harness = createDeploymentHarness();
    const deployment = await harness.start();
    await harness.advanceTo(afterClose(4));
    expect(harness.notices).toEqual([
      {
        kind: "opened",
        deploymentId: deployment.id,
        coin: "BTC",
        scriptName: "counting",
        time: bar(2),
      },
      {
        kind: "closed",
        deploymentId: deployment.id,
        coin: "BTC",
        scriptName: "counting",
        time: bar(4),
      },
    ]);
  });

  it("静音：开平仓与出错不推，自动暂停照常推；用户停止不推", async () => {
    const harness = createDeploymentHarness();
    const deployment = await harness.start(
      countingSource("if (n >= warm + 2) {\n  const b: any = null;\n  b.call(n);\n}"),
    );
    expect(await harness.runner.mute(deployment.id, true)).toMatchObject({
      ok: true,
      deployment: { muted: true },
    });
    await harness.advanceTo(afterClose(4));
    expect(harness.notices.map((notice) => notice.kind)).toEqual(["paused_errors"]);
    await harness.runner.stop(deployment.id);
    expect(harness.notices.map((notice) => notice.kind)).toEqual(["paused_errors"]);
  });
});

describe("引擎变更记录", () => {
  it("引擎升级后第一次推进：在部署上记一条升级（从哪个版本到哪个、变更说明），之后不重复", async () => {
    const harness = createDeploymentHarness();
    const deployment = await harness.start();
    const snapshot = harness.deps.deployments.snapshot(deployment.id);
    if (snapshot === null) throw new Error("no snapshot");
    harness.deps.deployments.save(
      { ...deployment, engineVersion: "2026.11.1.4" },
      {
        snapshot,
        events: [],
        equity: null,
      },
    );
    await harness.advanceTo(afterClose(2));
    const upgrades = deploymentView(harness.deps, deployment.id)?.events.filter(
      (event) => event.kind === "engine_upgraded",
    );
    expect(upgrades).toEqual([
      {
        kind: "engine_upgraded",
        time: afterClose(2),
        from: "2026.11.1.4",
        to: ENGINE_VERSION,
        changes: engineChangesSince("2026.11.1.4"),
      },
    ]);
    expect(harness.deps.deployments.get(deployment.id)?.engineVersion).toBe(ENGINE_VERSION);
    // 查询接口单列全部升级记录：不会被大量成交挤出最近事件。
    expect(deploymentView(harness.deps, deployment.id)?.engineUpgrades).toEqual(upgrades);
  });
});
