import { describe, expect, it } from "vitest";

import type { LiveAccountFill } from "../domain/live/account";
import { afterClose, H4, LAST_WARM_BAR } from "./__fixtures__/deploymentHarness";
import { startLiveHarness } from "./__fixtures__/liveDeploymentHarness";
import { nextDeploymentWake } from "./deployments";

const fill = (overrides: Partial<LiveAccountFill>): LiveAccountFill => ({
  tid: 1,
  oid: 5,
  coin: "BTC",
  px: "80000",
  sz: "0.01",
  side: "buy",
  time: 0,
  fee: "0.36",
  builderFee: "0.04",
  ...overrides,
});

/** 第 1 根交易根收盘后 65 秒那一分钟（补挂离场单的幂等键取这一分钟的起点）。 */
const SYNC_MINUTE = LAST_WARM_BAR + 2 * H4 + 60_000;

describe("实盘每分钟对账（SIGLA-2045）：SQLite + fake Bot + fake HL 账户", () => {
  it("仓位和账本一致：只读仓位（权重 2），不拉成交明细、不发单、不产生事件", async () => {
    // 挂着开仓单：不空闲，要做分钟对账（空闲的见 liveIdle.test.ts，SIGLA-2269）
    const h = await openedByLimitFill();
    h.accounts.calls.length = 0;
    const eventsBefore = h.view().events.length;

    expect(await h.runner.syncLive()).toEqual([]);

    expect(h.accounts.calls.map((call) => call.method)).toEqual(["openPosition"]);
    expect(h.accounts.calls[0]).toMatchObject({ masterAddress: `0x${"a".repeat(40)}`, arg: "BTC" });
    expect(h.gateway.requests).toEqual([]);
    expect(h.view().events).toHaveLength(eventsBefore);
  });

  it("限价开仓单在两根之间成交：拉成交明细记账、推开仓，一分钟内补挂脚本声明的止损（sync 幂等键）", async () => {
    const h = await startLiveHarness(
      "if (n === 1) { strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 }); strategy.exit('bracket', 'L', { stop: 75000 }); }",
    );
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
    await h.advance(1);
    expect(h.gateway.requests.map(({ request }) => request.action.kind)).toEqual(["order"]);
    h.gateway.requests.length = 0;
    h.gateway.outcome = { status: "applied", orders: [{ oid: 20, cloid: null, role: "sl" }] };

    const filledAt = afterClose(1) + 60_000;
    h.accounts.position = "0.01";
    h.accounts.accountFills = [
      {
        tid: 1,
        oid: 5,
        coin: "BTC",
        px: "80000",
        sz: "0.01",
        side: "buy",
        time: filledAt,
        fee: "0.36",
        builderFee: "0.04",
      },
    ];
    h.at(filledAt + 5_000);
    h.accounts.calls.length = 0;

    expect(await h.runner.syncLive()).toEqual([]);

    // 成交与资金费一起拉：资金费要和成交按同一条时间线归属
    expect(h.accounts.calls.map((call) => call.method)).toEqual([
      "openPosition",
      "fills",
      "funding",
    ]);
    expect(h.snapshot().live?.ledger).toMatchObject({
      fees: "0.36",
      builderFees: "0.04",
      position: { entryId: "L", size: "0.01", entryPrice: "80000" },
      orders: [{ intentId: "bracket", role: "sl", oid: 20 }],
    });
    expect(h.notices.map((notice) => notice.kind)).toContain("live_opened");
    expect(h.gateway.requests.map(({ request }) => request)).toEqual([
      expect.objectContaining({
        key: { barOpenTime: SYNC_MINUTE, seq: 0, source: "sync" },
        action: { kind: "position_tpsl", coin: "BTC", tpTriggerPx: null, slTriggerPx: "75000" },
      }),
    ]);
  });

  it("对完账仍和账户对不上（所有者手动交易）：记一条 position_drift，不发单；同一个偏差不每分钟重复记", async () => {
    // 持仓 0.01、离场单挂好：不空闲，要做分钟对账（空闲的见 liveIdle.test.ts，SIGLA-2269）
    const h = await startLiveHarness(
      "if (n === 1) { strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); strategy.exit('stop', 'L', { stop: 75000 }); }",
    );
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "80000" },
      { status: "applied", orders: [{ oid: 10, cloid: null, role: "sl" }] },
    ];
    await h.advance(1);
    h.gateway.requests.length = 0;
    const manualAt = afterClose(1) + 120_000;
    h.accounts.position = "0.03";
    h.accounts.accountFills = [
      {
        tid: 7,
        oid: 999,
        coin: "BTC",
        px: "81000",
        sz: "0.02",
        side: "buy",
        time: manualAt,
        fee: "0.5",
        builderFee: "0",
      },
    ];
    h.at(manualAt + 5_000);

    await h.runner.syncLive();
    await h.runner.syncLive();

    const drifts = h.view().events.filter((event) => event.kind === "position_drift");
    expect(drifts).toEqual([
      {
        kind: "position_drift",
        time: manualAt + 5_000,
        expected: "0.01",
        actual: "0.03",
        actualEntryPrice: null,
      },
    ]);
    expect(h.gateway.requests).toEqual([]);
    expect(h.snapshot().live?.ledger).toMatchObject({ position: { size: "0.01" }, fees: "0" });
  });

  it("仓位级止损止盈的回执不带 oid：分钟对账认领一次；之后交易所触发止损，平仓记账并推实盘平仓", async () => {
    const h = await startLiveHarness(
      "if (n === 1) { strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); strategy.exit('bracket', 'L', { stop: 80000, limit: 90000 }); }",
    );
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "85000" },
      { status: "applied" },
    ];
    await h.advance(1);
    h.accounts.position = "0.01";
    h.accounts.triggers = [
      { oid: 30, role: "sl", triggerPx: "80000" },
      { oid: 31, role: "tp", triggerPx: "90000" },
    ];
    h.accounts.calls.length = 0;

    await h.runner.syncLive();
    await h.runner.syncLive();

    // 第一次：认领 oid；启动后持仓过了一个整点，顺带拉一次成交与资金费。第二次：只读仓位。
    expect(h.accounts.calls.map((call) => call.method)).toEqual([
      "openPosition",
      "triggerOrders",
      "fills",
      "funding",
      "openPosition",
    ]);
    expect(h.snapshot().live?.ledger.orders).toEqual([
      expect.objectContaining({ intentId: "bracket", role: "sl", oid: 30 }),
      expect.objectContaining({ intentId: "bracket", role: "tp", oid: 31 }),
    ]);

    const stoppedAt = afterClose(1) + 180_000;
    h.accounts.position = "0";
    h.accounts.accountFills = [
      {
        tid: 40,
        oid: 30,
        coin: "BTC",
        px: "80000",
        sz: "0.01",
        side: "sell",
        time: stoppedAt,
        fee: "0.36",
        builderFee: "0",
      },
    ];
    h.at(stoppedAt + 5_000);
    await h.runner.syncLive();

    expect(h.snapshot().live?.ledger).toMatchObject({ position: null, orders: [] });
    const trade = h.view().events.find((event) => event.kind === "trade");
    expect(trade).toMatchObject({ trade: { exitOrderId: "bracket", exitTrigger: "stop" } });
    expect(h.notices.map((notice) => notice.kind)).toEqual(["live_opened", "live_closed"]);
  });

  it("每根收盘先对一遍成交明细和资金费再求值：回执没带的手续费、整点资金费都补进账本", async () => {
    const h = await startLiveHarness(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "85000" },
    ];
    await h.advance(1);
    expect(h.snapshot().live?.ledger).toMatchObject({ fees: "0", funding: "0" });

    const openedAt = afterClose(1) - 10_000;
    const fundingHour = afterClose(1) + 3_600_000 - 10_000;
    h.accounts.accountFills = [
      {
        tid: 1,
        oid: 1,
        coin: "BTC",
        px: "85000",
        sz: "0.01",
        side: "buy",
        time: openedAt,
        fee: "0.36",
        builderFee: "0.04",
      },
    ];
    h.accounts.accountFunding = [{ time: fundingHour, coin: "BTC", usdc: "-0.5", szi: "0.01" }];
    h.accounts.calls.length = 0;

    await h.advance(2);

    expect(h.accounts.calls.map((call) => call.method)).toEqual(["fills", "funding"]);
    expect(h.snapshot().live?.ledger).toMatchObject({
      fees: "0.36",
      builderFees: "0.04",
      funding: "-0.5",
      position: { size: "0.01", entryHlFee: "0.32", entryBuilderFee: "0.04", funding: "-0.5" },
    });
  });

  it("有不空闲的实盘部署时 alarm 每分钟醒一次（下一个整分钟后 5 秒），没开开关就不为对账醒", async () => {
    const h = await openedByLimitFill();
    // 收盘落在整分钟上：收盘后 17s 的下一分钟后 5 秒 = 收盘后 65s（afterClose = 收盘后 10s）
    h.at(afterClose(1) + 7_000);
    expect(nextDeploymentWake(h.deps)).toBe(afterClose(1) + 55_000);
    expect(nextDeploymentWake({ ...h.deps, live: { ...h.deps.live, enabled: false } })).toBe(null);
  });

  async function openedByLimitFill() {
    const h = await startLiveHarness(
      "if (n === 1) { strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 }); strategy.exit('bracket', 'L', { stop: 75000 }); }",
    );
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
    await h.advance(1);
    h.gateway.requests.length = 0;
    return h;
  }

  it("仓位读到了、成交明细晚一步：第一次对不上先不报偏差，下一分钟成交到了就照常记账", async () => {
    const h = await openedByLimitFill();
    const filledAt = afterClose(1) + 60_000;
    h.gateway.outcome = { status: "applied", orders: [{ oid: 20, cloid: null, role: "sl" }] };
    h.accounts.position = "0.01";
    h.at(filledAt + 5_000);
    await h.runner.syncLive();
    expect(h.view().events.filter((event) => event.kind === "position_drift")).toEqual([]);

    h.accounts.accountFills = [fill({ time: filledAt })];
    h.at(filledAt + 65_000);
    await h.runner.syncLive();

    expect(h.view().events.filter((event) => event.kind === "position_drift")).toEqual([]);
    expect(h.snapshot().live?.ledger.position).toMatchObject({ size: "0.01" });
  });

  it("补挂离场单被拒：下一分钟换新的幂等键重试，直到挂上", async () => {
    const h = await openedByLimitFill();
    const filledAt = afterClose(1) + 60_000;
    h.accounts.position = "0.01";
    h.accounts.accountFills = [fill({ time: filledAt })];
    h.gateway.outcomes = [{ status: "rejected", cloid: null, reason: "busy" }];
    h.at(filledAt + 5_000);
    await h.runner.syncLive();
    h.gateway.outcome = { status: "applied", orders: [{ oid: 20, cloid: null, role: "sl" }] };
    h.at(filledAt + 65_000);
    await h.runner.syncLive();

    expect(h.gateway.requests.map(({ request }) => request.key)).toEqual([
      { barOpenTime: SYNC_MINUTE, seq: 0, source: "sync" },
      { barOpenTime: SYNC_MINUTE + 60_000, seq: 0, source: "sync" },
    ]);
    expect(h.snapshot().live?.ledger.orders).toEqual([
      expect.objectContaining({ role: "sl", oid: 20 }),
    ]);
  });

  it("两根之间止损已触发、仓位平了：之前那个整点的资金费仍按当时的持仓记上", async () => {
    const h = await openedByLimitFill();
    const filledAt = afterClose(1) + 60_000;
    h.gateway.outcome = { status: "applied", orders: [{ oid: 20, cloid: null, role: "sl" }] };
    h.accounts.position = "0.01";
    h.accounts.accountFills = [fill({ time: filledAt })];
    h.at(filledAt + 5_000);
    await h.runner.syncLive();

    const fundingHour = filledAt - (filledAt % 3_600_000) + 3_600_000;
    const stoppedAt = fundingHour + 1_800_000;
    h.accounts.position = "0";
    h.accounts.accountFills = [
      fill({ time: filledAt }),
      fill({
        tid: 2,
        oid: 20,
        side: "sell",
        px: "75000",
        time: stoppedAt,
        fee: "0.3",
        builderFee: "0",
      }),
    ];
    h.accounts.accountFunding = [{ time: fundingHour, coin: "BTC", usdc: "-0.4", szi: "0.01" }];
    h.at(stoppedAt + 5_000);
    await h.runner.syncLive();

    expect(h.snapshot().live?.ledger).toMatchObject({ position: null, funding: "-0.4" });
  });

  it("持仓没变：每个整点过后拉一次资金费记账，同一个整点不重复拉", async () => {
    const h = await openedByLimitFill();
    const filledAt = afterClose(1) + 60_000;
    h.gateway.outcome = { status: "applied", orders: [{ oid: 20, cloid: null, role: "sl" }] };
    h.accounts.position = "0.01";
    h.accounts.accountFills = [fill({ time: filledAt })];
    h.at(filledAt + 5_000);
    await h.runner.syncLive();

    const fundingHour = filledAt - (filledAt % 3_600_000) + 3_600_000;
    h.accounts.accountFunding = [{ time: fundingHour, coin: "BTC", usdc: "-0.4", szi: "0.01" }];
    h.accounts.calls.length = 0;
    h.at(fundingHour + 6 * 60_000);
    await h.runner.syncLive();
    h.at(fundingHour + 7 * 60_000);
    await h.runner.syncLive();

    expect(h.snapshot().live?.ledger.funding).toBe("-0.4");
    expect(h.accounts.calls.filter((call) => call.method === "funding")).toHaveLength(1);
  });
});

describe("保底止损（SIGLA-2270）：脚本没声明止损也在交易所上挂一张，被它平掉 = 回撤上限触发", () => {
  it("开仓后同一根就挂上：并进仓位级止损，价 = 权益回撤到 30% 上限的那个价", async () => {
    const h = await startLiveHarness(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "85000", fee: "0.2" },
      { status: "applied" },
    ];

    await h.advance(1);

    // 开仓价处的权益 1000 − 0.2 = 999.8；1000 × 70% = 700 → 85000 − 299.8 / 0.01 = 55020
    expect(h.gateway.requests.map(({ request }) => request.action)).toEqual([
      expect.objectContaining({ kind: "order", side: "buy" }),
      { kind: "position_tpsl", coin: "BTC", tpTriggerPx: null, slTriggerPx: "55020" },
    ]);
    expect(h.snapshot().live?.floorStop).toEqual({
      entryTime: expect.any(Number),
      size: "0.01",
      price: "55020",
    });
  });

  it("交易所上的保底止损成交了：分钟对账记平仓，按回撤上限停止并推送", async () => {
    const h = await startLiveHarness(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "85000", fee: "0.2" },
      { status: "applied" },
    ];
    await h.advance(1);
    h.accounts.position = "0.01";
    h.accounts.triggers = [{ oid: 30, role: "sl", triggerPx: "55020" }];
    await h.runner.syncLive();
    expect(h.snapshot().live?.ledger.orders).toEqual([
      expect.objectContaining({ intentId: "drawdown_floor", role: "sl", oid: 30 }),
    ]);

    const hitAt = afterClose(1) + 180_000;
    h.accounts.position = "0";
    h.accounts.accountFills = [
      fill({
        tid: 41,
        oid: 30,
        px: "55020",
        side: "sell",
        time: hitAt,
        fee: "0.25",
        builderFee: "0",
      }),
    ];
    h.at(hitAt + 5_000);
    await h.runner.syncLive();

    expect(h.view().deployment).toMatchObject({ status: "stopped", stopReason: "drawdown" });
    expect(h.view().events.find((event) => event.kind === "trade")).toMatchObject({
      trade: { exitOrderId: "drawdown_floor", exitTrigger: "stop", exitPrice: "55020" },
    });
    expect(h.notices.map((notice) => notice.kind)).toContain("stopped_drawdown");
  });

  it("限价开仓在两根之间成交：分钟对账记账后一分钟内挂上保底止损", async () => {
    const h = await startLiveHarness(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 });",
    );
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
    await h.advance(1);
    h.gateway.requests.length = 0;
    h.gateway.outcome = { status: "applied" };
    const filledAt = afterClose(1) + 60_000;
    h.accounts.position = "0.01";
    h.accounts.accountFills = [fill({ time: filledAt })];
    h.at(filledAt + 5_000);

    await h.runner.syncLive();

    // 开仓价处的权益 1000 − 0.36 = 999.64 → 80000 − 299.64 / 0.01 = 50036
    expect(h.gateway.requests.map(({ request }) => request)).toEqual([
      expect.objectContaining({
        key: { barOpenTime: SYNC_MINUTE, seq: 0, source: "sync" },
        action: { kind: "position_tpsl", coin: "BTC", tpTriggerPx: null, slTriggerPx: "50036" },
      }),
    ]);
  });

  /** 开好仓、挂上保底止损并在分钟对账里认领了 oid 30；`floorHitAt` 时交易所上的保底止损成交、仓位清零。 */
  async function floorFilled(floorHitAt: number) {
    const h = await startLiveHarness(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "85000", fee: "0.2" },
      { status: "applied" },
    ];
    await h.advance(1);
    h.accounts.position = "0.01";
    h.accounts.triggers = [{ oid: 30, role: "sl", triggerPx: "55020" }];
    await h.runner.syncLive();
    h.accounts.position = "0";
    h.accounts.accountFills = [
      fill({ tid: 41, oid: 30, px: "55020", side: "sell", time: floorHitAt, fee: "0.25" }),
    ];
    return h;
  }

  it("收盘对账才发现保底止损成交了（两次分钟对账之间）：按回撤上限停止，这根不再求值", async () => {
    const h = await floorFilled(afterClose(2) - 30_000);

    await h.advance(2);

    expect(h.view().deployment).toMatchObject({ status: "stopped", stopReason: "drawdown" });
    expect(h.notices.map((notice) => notice.kind)).toContain("stopped_drawdown");
  });

  it("用户停止时对账发现保底止损已经成交：停止原因记回撤上限，不是用户", async () => {
    const h = await floorFilled(afterClose(1) + 180_000);
    h.at(afterClose(1) + 185_000);

    expect(await h.runner.stop(h.id, "keep")).toMatchObject({
      ok: true,
      deployment: { status: "stopped", stopReason: "drawdown" },
    });
  });

  it("停止的两种选择：保留持仓时保底止损留在交易所上交给所有者；平仓时随仓位清零由 HL 自动撤，不另发撤单", async () => {
    const opened = async () => {
      const h = await startLiveHarness(
        "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
      );
      h.gateway.outcomes = [
        { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "85000", fee: "0.2" },
        { status: "applied", orders: [{ oid: 30, cloid: null, role: "sl" }] },
      ];
      await h.advance(1);
      h.accounts.position = "0.01";
      h.gateway.requests.length = 0;
      return h;
    };

    const kept = await opened();
    expect(await kept.runner.stop(kept.id, "keep")).toMatchObject({ ok: true });
    expect(kept.gateway.requests).toEqual([]);
    expect(kept.snapshot().live?.ledger.orders).toEqual([
      expect.objectContaining({ intentId: "drawdown_floor", role: "sl", oid: 30 }),
    ]);

    const closed = await opened();
    closed.gateway.outcomes = [
      { status: "filled", cloid: "c2", oid: 2, filledSize: "0.01", avgPx: "86000", fee: "0.3" },
    ];
    expect(await closed.runner.stop(closed.id)).toMatchObject({ ok: true });
    expect(closed.gateway.requests.map(({ request }) => request.action.kind)).toEqual(["order"]);
    expect(closed.snapshot().live?.ledger).toMatchObject({ position: null, orders: [] });
  });
});
