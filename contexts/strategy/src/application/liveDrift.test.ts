import { describe, expect, it } from "vitest";

import type { LiveAccountFill } from "../domain/live/account";
import { afterClose } from "./__fixtures__/deploymentHarness";
import { startLiveHarness } from "./__fixtures__/liveDeploymentHarness";

/** fake Bot 的委托绑定主账户。 */
const MASTER = `0x${"a".repeat(40)}`;

const fill = (overrides: Partial<LiveAccountFill>): LiveAccountFill => ({
  tid: 100,
  oid: 999,
  coin: "BTC",
  px: "86000",
  sz: "0.01",
  side: "buy",
  time: 0,
  fee: "0.4",
  builderFee: "0",
  ...overrides,
});

/** 第 1 根交易根收盘时市价开多 0.01 @85000（开仓单成交回执），并在交易所上挂好止损。 */
async function holdingLong() {
  const h = await startLiveHarness(
    "if (n === 1) { strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); strategy.exit('stop', 'L', { stop: 80000 }); }",
  );
  h.gateway.outcomes = [
    { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "85000" },
    { status: "applied", orders: [{ oid: 10, cloid: null, role: "sl" }] },
  ];
  await h.advance(1);
  h.accounts.position = "0.01";
  h.accounts.entryPrice = "85000";
  h.gateway.requests.length = 0;
  return h;
}

/** 两次分钟对账：第一次看到偏差先不报，第二次还一样才算仓位偏差。 */
async function syncTwice(h: Awaited<ReturnType<typeof startLiveHarness>>, at: number) {
  h.at(at);
  await h.runner.syncLive();
  await h.runner.syncLive();
}

describe("实盘仓位偏差（SIGLA-2048）：SQLite + fake Bot + fake HL 账户", () => {
  it("运行中被手动交易改了仓位：第二分钟还对不上就暂停（原因 drift），撤掉未成交的开仓单，推送不能静音", async () => {
    const h = await startLiveHarness(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 });",
    );
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
    await h.advance(1);
    await h.runner.mute(h.id, true);
    h.gateway.requests.length = 0;
    const manualAt = afterClose(1) + 60_000;
    h.accounts.position = "0.02";
    h.accounts.accountFills = [fill({ sz: "0.02", time: manualAt })];

    await syncTwice(h, manualAt + 5_000);

    expect(h.view().deployment).toMatchObject({ status: "paused", pauseReason: "drift" });
    expect(h.gateway.requests.map(({ request }) => request.action)).toEqual([
      { kind: "cancel", coin: "BTC", oids: [5] },
    ]);
    expect(
      h.view().events.filter((event) => event.kind === "paused" || event.kind === "position_drift"),
    ).toMatchObject([
      { kind: "paused", reason: "drift" },
      { kind: "position_drift", expected: "0", actual: "0.02" },
    ]);
    expect(h.notices.map((notice) => notice.kind)).toEqual(["paused_drift"]);
  });

  it("手动加仓：直接恢复返回「部署记录 vs 交易所实际」；选按实际继续，手动成交并入本部署的仓位，不推开仓", async () => {
    const h = await holdingLong();
    const manualAt = afterClose(1) + 60_000;
    h.accounts.position = "0.02";
    h.accounts.entryPrice = "85500";
    h.accounts.accountFills = [fill({ time: manualAt })];
    await syncTwice(h, manualAt + 5_000);
    expect(h.view().deployment.pauseReason).toBe("drift");

    expect(await h.runner.resume(h.id, "mobile")).toEqual({
      ok: false,
      error: "position_drift",
      recorded: { size: "0.01", entryPrice: "85000" },
      actual: { size: "0.02", entryPrice: "85500" },
    });
    expect(h.view().deployment.status).toBe("paused");

    expect(await h.runner.resume(h.id, "mobile", "actual")).toMatchObject({
      ok: true,
      deployment: { status: "running", pauseReason: null },
    });
    expect(h.snapshot().live).toMatchObject({
      ledger: { position: { entryId: "L", size: "0.02", entryPrice: "85500" }, fees: "0.4" },
    });
    expect(h.snapshot().live?.drift).toBeUndefined();
    expect(h.snapshot().live?.manualFills).toBeUndefined();
    expect(h.view().events.slice(0, 3)).toMatchObject([
      { kind: "resumed" },
      { kind: "drift_settled", from: "0.01", to: "0.02" },
      { kind: "fill", fill: { orderId: "manual", action: "open", trigger: "manual" } },
    ]);
    expect(h.notices.map((notice) => notice.kind)).toEqual(["live_opened", "paused_drift"]);
    expect(h.gateway.requests).toEqual([]);
  });

  it("偏差事件带上交易所上的开仓价（SIGLA-2053：偏差 sheet 并排对比开仓价）；手动全平时为 null", async () => {
    const h = await holdingLong();
    const manualAt = afterClose(1) + 60_000;
    h.accounts.position = "0.02";
    h.accounts.entryPrice = "85500";
    h.accounts.accountFills = [fill({ time: manualAt })];
    await syncTwice(h, manualAt + 5_000);

    expect(h.view().events.find((event) => event.kind === "position_drift")).toEqual({
      kind: "position_drift",
      time: manualAt + 5_000,
      expected: "0.01",
      actual: "0.02",
      actualEntryPrice: "85500",
    });

    h.accounts.position = "0";
    h.accounts.entryPrice = null;
    await syncTwice(h, manualAt + 400_000);

    expect(h.view().events.find((event) => event.kind === "position_drift")).toMatchObject({
      actual: "0",
      actualEntryPrice: null,
    });
  });

  it("手动全平：按实际继续，记一笔手动平仓（按 HL 成交价算盈亏），部署空仓接着跑", async () => {
    const h = await holdingLong();
    const manualAt = afterClose(1) + 60_000;
    h.accounts.position = "0";
    h.accounts.entryPrice = null;
    h.accounts.accountFills = [fill({ side: "sell", px: "84000", time: manualAt })];
    await syncTwice(h, manualAt + 5_000);

    expect(await h.runner.resume(h.id, "mobile", "actual")).toMatchObject({ ok: true });

    expect(h.snapshot().live?.ledger).toMatchObject({ position: null, realizedPnl: "-10" });
    expect(h.view().events.find((event) => event.kind === "trade")).toMatchObject({
      trade: { exitOrderId: "manual", exitTrigger: "manual", grossPnl: "-10" },
    });
    expect(h.notices.map((notice) => notice.kind)).toEqual(["live_opened", "paused_drift"]);
  });

  it("手动部分平仓：按实际继续，多出的价差盈亏算部署的，剩下的仓位接着由脚本管", async () => {
    const h = await holdingLong();
    const manualAt = afterClose(1) + 60_000;
    h.accounts.position = "0.005";
    h.accounts.accountFills = [fill({ side: "sell", sz: "0.005", px: "87000", time: manualAt })];
    await syncTwice(h, manualAt + 5_000);

    expect(await h.runner.resume(h.id, "mobile", "actual")).toMatchObject({ ok: true });

    expect(h.snapshot().live?.ledger).toMatchObject({
      position: { entryId: "L", size: "0.005", entryPrice: "85000" },
      realizedPnl: "10",
    });
  });

  it("用户暂停中手动交易：偏差照样记下，暂停原因不变、不另推；恢复时同样要二选一", async () => {
    const h = await holdingLong();
    await h.runner.pause(h.id);
    const manualAt = afterClose(1) + 60_000;
    h.accounts.position = "0.02";
    h.accounts.entryPrice = "85500";
    h.accounts.accountFills = [fill({ time: manualAt })];
    await syncTwice(h, manualAt + 5_000);

    expect(h.view().deployment).toMatchObject({ status: "paused", pauseReason: "user" });
    expect(h.view().events[0]).toMatchObject({ kind: "position_drift" });
    expect(h.notices.map((notice) => notice.kind)).toEqual(["live_opened"]);
    expect(await h.runner.resume(h.id, "mobile")).toMatchObject({ error: "position_drift" });
  });

  it("偏差已经消失（手动开了又平）：攒着的手动成交清掉，恢复不用选", async () => {
    const h = await holdingLong();
    const manualAt = afterClose(1) + 60_000;
    h.accounts.position = "0.02";
    h.accounts.entryPrice = "85500";
    h.accounts.accountFills = [fill({ time: manualAt })];
    await syncTwice(h, manualAt + 5_000);
    h.accounts.position = "0.01";
    h.accounts.entryPrice = "85000";
    h.accounts.accountFills.push(fill({ tid: 101, side: "sell", time: manualAt + 60_000 }));
    h.at(manualAt + 65_000);
    await h.runner.syncLive();

    expect(h.snapshot().live?.drift).toBeUndefined();
    expect(h.snapshot().live?.manualFills).toBeUndefined();
    expect(await h.runner.resume(h.id, "mobile")).toMatchObject({ ok: true });
    expect(h.snapshot().live?.ledger.position).toMatchObject({ size: "0.01", entryPrice: "85000" });
  });

  it("仓位偏差中也能停止（照常二选一）：平仓只平本部署记录的那份", async () => {
    const h = await holdingLong();
    const manualAt = afterClose(1) + 60_000;
    h.accounts.position = "0.02";
    h.accounts.accountFills = [fill({ time: manualAt })];
    await syncTwice(h, manualAt + 5_000);
    h.gateway.requests.length = 0;
    h.gateway.outcome = {
      status: "filled",
      cloid: "s",
      oid: 50,
      filledSize: "0.01",
      avgPx: "86000",
    };

    expect(await h.runner.stop(h.id)).toMatchObject({
      ok: true,
      deployment: { status: "stopped" },
    });
    expect(h.gateway.requests[0]?.request.action).toMatchObject({
      kind: "order",
      side: "sell",
      size: "0.01",
      reduceOnly: true,
    });
  });

  it("偏差中手动减过仓再停止（平仓）：被手动平掉的那份按 HL 成交价补记，只平交易所上还剩的", async () => {
    const h = await holdingLong();
    const manualAt = afterClose(1) + 60_000;
    h.accounts.position = "0.005";
    h.accounts.accountFills = [fill({ side: "sell", sz: "0.005", px: "87000", time: manualAt })];
    await syncTwice(h, manualAt + 5_000);
    h.gateway.requests.length = 0;
    h.gateway.outcome = {
      status: "filled",
      cloid: "s",
      oid: 50,
      filledSize: "0.005",
      avgPx: "86000",
    };

    expect(await h.runner.stop(h.id)).toMatchObject({
      ok: true,
      deployment: { stopReason: "user" },
    });
    expect(h.gateway.requests.map(({ request }) => request.action)).toEqual([
      expect.objectContaining({ kind: "order", side: "sell", size: "0.005", reduceOnly: true }),
    ]);
    expect(h.snapshot().live?.ledger).toMatchObject({ position: null, realizedPnl: "15" });
    expect(h.view().events.filter((event) => event.kind === "trade")).toMatchObject([
      { trade: { exitOrderId: "deployment_stop", grossPnl: "5" } },
      { trade: { exitOrderId: "manual", grossPnl: "10" } },
    ]);
  });

  it("偏差中手动全平过再停止（平仓）：补记手动平仓，不再下平仓单，直接停止", async () => {
    const h = await holdingLong();
    const manualAt = afterClose(1) + 60_000;
    h.accounts.position = "0";
    h.accounts.accountFills = [fill({ side: "sell", px: "84000", time: manualAt })];
    await syncTwice(h, manualAt + 5_000);
    h.gateway.requests.length = 0;

    expect(await h.runner.stop(h.id)).toMatchObject({
      ok: true,
      deployment: { status: "stopped" },
    });
    expect(h.gateway.requests).toEqual([]);
    expect(h.snapshot().live?.ledger).toMatchObject({ position: null, realizedPnl: "-10" });
  });

  it("偏差暂停时 Bot 抛异常没暂停成：下一分钟接着暂停，只推一次", async () => {
    const h = await startLiveHarness(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 });",
    );
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
    await h.advance(1);
    const manualAt = afterClose(1) + 60_000;
    h.accounts.position = "0.02";
    h.accounts.accountFills = [fill({ sz: "0.02", time: manualAt })];
    const submit = h.gateway.submit.bind(h.gateway);
    h.gateway.submit = () => Promise.reject(new Error("bot unavailable"));

    h.at(manualAt + 5_000);
    await h.runner.syncLive();
    expect(await h.runner.syncLive()).toHaveLength(1);
    expect(h.view().deployment.status).toBe("running");

    h.gateway.submit = submit;
    h.at(manualAt + 65_000);
    await h.runner.syncLive();

    expect(h.view().deployment).toMatchObject({ status: "paused", pauseReason: "drift" });
    expect(h.view().events.filter((event) => event.kind === "position_drift")).toHaveLength(1);
    expect(h.notices.map((notice) => notice.kind)).toEqual(["paused_drift"]);
  });

  it("早先手动开了又平（当时仓位对得上，没拉明细）、后来又手动加仓：按实际继续只记后来那笔", async () => {
    const h = await holdingLong();
    const scalpAt = afterClose(1) + 10_000;
    h.accounts.accountFills = [
      fill({ tid: 100, time: scalpAt }),
      fill({ tid: 101, side: "sell", px: "86500", time: scalpAt + 5_000 }),
    ];
    h.at(scalpAt + 50_000);
    await h.runner.syncLive();
    const manualAt = afterClose(1) + 120_000;
    h.accounts.position = "0.015";
    h.accounts.entryPrice = "85666.67";
    h.accounts.accountFills.push(fill({ tid: 102, sz: "0.005", px: "87000", time: manualAt }));
    await syncTwice(h, manualAt + 5_000);

    expect(await h.runner.resume(h.id, "mobile", "actual")).toMatchObject({ ok: true });

    expect(h.snapshot().live?.ledger).toMatchObject({
      realizedPnl: "0",
      position: { entryId: "L", size: "0.015" },
    });
  });
});

describe("实盘被强平（SIGLA-2048）：直接停止并推送", () => {
  it("分钟对账发现本账户被强平：按强平记账、停止（原因 liquidated），推实盘专用的「被强平」，静音也推", async () => {
    const h = await holdingLong();
    await h.runner.mute(h.id, true);
    const liquidatedAt = afterClose(1) + 60_000;
    h.accounts.position = "0";
    h.accounts.accountFills = [
      fill({ side: "sell", px: "80500", time: liquidatedAt, fee: "0", liquidatedUser: MASTER }),
    ];
    h.at(liquidatedAt + 5_000);

    await h.runner.syncLive();

    expect(h.view().deployment).toMatchObject({
      status: "stopped",
      stopReason: "liquidated",
      nextRunAt: null,
    });
    expect(h.view().events.find((event) => event.kind === "trade")).toMatchObject({
      trade: { exitOrderId: "liquidation", exitTrigger: "liquidation", grossPnl: "-45" },
    });
    expect(h.gateway.requests).toEqual([]);
    expect(h.notices.map((notice) => notice.kind)).toEqual(["live_opened", "live_liquidated"]);
  });

  it("只被强平一部分：剩下的市价只减仓平掉，照样停止", async () => {
    const h = await holdingLong();
    const liquidatedAt = afterClose(1) + 60_000;
    h.accounts.position = "0.006";
    h.accounts.accountFills = [
      fill({ side: "sell", sz: "0.004", px: "80500", time: liquidatedAt, liquidatedUser: MASTER }),
    ];
    h.gateway.outcome = {
      status: "filled",
      cloid: "s",
      oid: 50,
      filledSize: "0.006",
      avgPx: "80400",
    };
    h.at(liquidatedAt + 5_000);

    await h.runner.syncLive();

    expect(h.gateway.requests.map(({ request }) => request.action)).toEqual([
      expect.objectContaining({ kind: "order", side: "sell", size: "0.006", reduceOnly: true }),
    ]);
    expect(h.view().deployment).toMatchObject({ status: "stopped", stopReason: "liquidated" });
    expect(h.snapshot().live?.ledger.position).toBeNull();
  });

  it("收盘对账时才发现被强平：停止，这根不再求值发单", async () => {
    const h = await holdingLong();
    const liquidatedAt = afterClose(1) + 60_000;
    h.accounts.position = "0";
    h.accounts.accountFills = [
      fill({ side: "sell", px: "80500", time: liquidatedAt, liquidatedUser: MASTER }),
    ];

    const signal = h.snapshot().signal;

    await h.advance(2);

    expect(h.view().deployment).toMatchObject({ status: "stopped", stopReason: "liquidated" });
    expect(h.gateway.requests).toEqual([]);
    expect(h.snapshot().signal).toEqual(signal);
  });

  it("对手方的强平成交（被强平的是别人）不算本部署被强平：按仓位偏差处理", async () => {
    const h = await holdingLong();
    const manualAt = afterClose(1) + 60_000;
    h.accounts.position = "0.02";
    h.accounts.accountFills = [fill({ time: manualAt, liquidatedUser: `0x${"b".repeat(40)}` })];

    await syncTwice(h, manualAt + 5_000);

    expect(h.view().deployment).toMatchObject({ status: "paused", pauseReason: "drift" });
  });

  it("用户停止时对账才发现已被强平：按被强平停止并推送（保留持仓也一样）", async () => {
    const h = await holdingLong();
    const liquidatedAt = afterClose(1) + 30_000;
    h.accounts.position = "0";
    h.accounts.accountFills = [
      fill({ side: "sell", px: "80500", time: liquidatedAt, liquidatedUser: MASTER }),
    ];
    h.at(liquidatedAt + 10_000);

    expect(await h.runner.stop(h.id, "keep")).toMatchObject({
      ok: true,
      deployment: { status: "stopped", stopReason: "liquidated" },
    });
    expect(h.notices.map((notice) => notice.kind)).toContain("live_liquidated");
  });

  it("恢复时对账才发现已被强平：不恢复，部署按被强平停止", async () => {
    const h = await holdingLong();
    const manualAt = afterClose(1) + 60_000;
    h.accounts.position = "0.02";
    h.accounts.accountFills = [fill({ time: manualAt })];
    await syncTwice(h, manualAt + 5_000);
    h.accounts.position = "0";
    h.accounts.accountFills.push(
      fill({
        tid: 101,
        side: "sell",
        sz: "0.02",
        px: "80500",
        time: manualAt + 90_000,
        liquidatedUser: MASTER,
      }),
    );
    h.at(manualAt + 100_000);

    expect(await h.runner.resume(h.id, "mobile", "actual")).toEqual({
      ok: false,
      error: "deployment_stopped",
    });
    expect(h.view().deployment).toMatchObject({ status: "stopped", stopReason: "liquidated" });
    expect(h.snapshot().live?.ledger.position).toBeNull();
  });
});
