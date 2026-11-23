import { expect, it } from "vitest";

import { afterClose } from "./__fixtures__/deploymentHarness";
import { startLiveHarness } from "./__fixtures__/liveDeploymentHarness";

it("分档止盈与保底止损并存，分钟对账记一档成交后保留下一档，清仓撤余单", async () => {
  const live = await startLiveHarness(
    `
    if (n === 1) {
      strategy.entry("L", "long", { qty: 0.01, qty_type: "fixed" });
      strategy.exit("X", "L", { take_profit_tiers: [
        { limit: 90000, qty_percent: 40 },
        { limit: 100000, qty_percent: 40 },
      ] });
    }
    if (n === 2) strategy.close("L");
  `,
    undefined,
    { maxDrawdownPct: "5" },
  );
  live.gateway.outcomes = [
    { status: "filled", oid: 1, cloid: "open", filledSize: "0.00999", avgPx: "80000" },
    { status: "applied", orders: [{ oid: 2, cloid: null, role: "sl" }] },
    { status: "resting", oid: 3, cloid: "near" },
    { status: "resting", oid: 4, cloid: "far" },
  ];
  expect(await live.advance(1)).toEqual([]);
  expect(live.gateway.requests.map(({ request }) => request.action)).toEqual([
    expect.objectContaining({ kind: "order", side: "buy" }),
    expect.objectContaining({
      kind: "position_tpsl",
      tpTriggerPx: null,
      slTriggerPx: expect.any(String),
    }),
    expect.objectContaining({
      kind: "order",
      size: "0.00399",
      reduceOnly: true,
      triggerKind: "tp",
      triggerPx: "90000",
    }),
    expect.objectContaining({
      kind: "order",
      size: "0.00399",
      reduceOnly: true,
      triggerKind: "tp",
      triggerPx: "100000",
    }),
  ]);
  const minute = afterClose(1) + 60_000;
  live.at(minute);
  live.accounts.position = "0.006";
  live.accounts.entryPrice = "80000";
  live.accounts.orderStatuses = {
    near: { oid: 3, status: "filled" },
    far: { oid: 4, status: "open" },
  };
  live.accounts.accountFills = [
    {
      oid: 3,
      tid: 2,
      coin: "BTC",
      px: "90000",
      sz: "0.00399",
      side: "sell",
      startPosition: "0.00999",
      time: minute - 1000,
      fee: "0",
      builderFee: "0",
    },
  ];
  live.gateway.requests.length = 0;
  expect(await live.runner.syncLive()).toEqual([]);
  expect(live.snapshot().live?.ledger.position?.size).toBe("0.006");
  expect(
    live.gateway.requests.some(
      ({ request: { action } }) => action.kind === "order" && action.triggerKind === "tp",
    ),
  ).toBe(false);
  expect(live.snapshot().live?.ledger.orders.find((order) => order.oid === 4)?.role).toBe("tp");
  expect(live.snapshot().live?.drift).toBeUndefined();

  // 远档在交易所撤掉后，分钟对账只补仍欠的这一档。
  live.at(minute + 60_000);
  live.accounts.orderStatuses["far"] = { oid: 4, status: "canceled", remainingSize: "0.00399" };
  live.gateway.outcomes = [{ status: "resting", oid: 6, cloid: "far-repaired" }];
  live.gateway.requests.length = 0;
  expect(await live.runner.syncLive()).toEqual([]);
  expect(live.gateway.requests.map(({ request }) => request.action)).toEqual([
    expect.objectContaining({
      kind: "order",
      size: "0.00399",
      triggerKind: "tp",
      triggerPx: "100000",
    }),
  ]);

  live.gateway.outcomes = [
    { status: "filled", oid: 5, cloid: "flat", filledSize: "0.006", avgPx: "80000" },
    { status: "applied" },
  ];
  live.gateway.requests.length = 0;
  expect(await live.advance(2)).toEqual([]);
  expect(live.gateway.requests.map(({ request }) => request.action)).toEqual([
    expect.objectContaining({ kind: "order", reduceOnly: true, size: "0.006" }),
    { kind: "cancel", coin: "BTC", oids: [6] },
  ]);
  expect(live.snapshot().live?.ledger.position).toBeNull();
});

it("同毫秒的止盈成交按成交前仓位串起来，tid 倒序也能一次对平", async () => {
  const live = await startLiveHarness(
    `
    if (n === 1) {
      strategy.entry("L", "long", { qty: 0.01, qty_type: "fixed" });
      strategy.exit("X", "L", { take_profit_tiers: [
        { limit: 90000, qty_percent: 30 },
        { limit: 100000, qty_percent: 70 },
      ] });
    }
  `,
    undefined,
    { maxDrawdownPct: "90" },
  );
  live.gateway.outcomes = [
    { status: "filled", oid: 1, cloid: "open", filledSize: "0.00999", avgPx: "80000" },
    { status: "resting", oid: 2, cloid: "near" },
    { status: "resting", oid: 3, cloid: "far" },
  ];
  expect(await live.advance(1)).toEqual([]);
  const minute = afterClose(1) + 60_000;
  const common = {
    coin: "BTC",
    side: "sell",
    time: minute - 1000,
    fee: "0",
    builderFee: "0",
  } as const;
  live.at(minute);
  live.accounts.orderStatuses = {
    near: { oid: 2, status: "filled" },
    far: { oid: 3, status: "filled" },
  };
  live.accounts.accountFills = [
    { ...common, oid: 3, tid: 1, px: "100000", sz: "0.007", startPosition: "0.007" },
    { ...common, oid: 2, tid: 2, px: "90000", sz: "0.00299", startPosition: "0.00999" },
  ];
  expect(await live.runner.syncLive()).toEqual([]);
  expect(live.snapshot().live?.ledger.position).toBeNull();
  expect(live.snapshot().live?.drift).toBeUndefined();
  expect(live.snapshot().live?.ledger.orders).toEqual([]);
  expect(
    live
      .view()
      .events.filter((event) => event.kind === "fill" && event.fill.trigger === "take_profit"),
  ).toMatchObject([
    { fill: { price: "100000", size: "0.007" } },
    { fill: { price: "90000", size: "0.00299" } },
  ]);
});

it("最低名义拒绝按档退避，其他档照挂，下一分钟不重试或推拒绝", async () => {
  const live = await startLiveHarness(
    `
    if (n === 1) {
      strategy.entry("L", "long", { qty: 0.01, qty_type: "fixed" });
      strategy.exit("X", "L", { take_profit_tiers: [
        { limit: 95000, qty_percent: 1.1 },
        { limit: 100000, qty_percent: 40 },
      ] });
    }
  `,
    undefined,
    { maxDrawdownPct: "90" },
  );
  live.gateway.outcomes = [
    { status: "filled", oid: 1, cloid: "open", filledSize: "0.01", avgPx: "80000" },
    { status: "rejected", cloid: "near", reason: "below_min_notional" },
    { status: "resting", oid: 3, cloid: "far" },
  ];
  expect(await live.advance(1)).toEqual([]);
  expect(live.snapshot().live?.rejections).toBe(0);
  expect(live.view().events.some(({ kind }) => kind === "rejected_signal")).toBe(false);
  live.accounts.position = "0.01";
  live.accounts.entryPrice = "80000";
  live.accounts.orderStatuses = { far: { oid: 3, status: "open" } };
  live.at(afterClose(1) + 60_000);
  live.gateway.requests.length = 0;
  expect(await live.runner.syncLive()).toEqual([]);
  expect(live.gateway.requests).toEqual([]);
  live.at(afterClose(1) + 6 * 60_000);
  live.gateway.outcomes = [{ status: "resting", oid: 4, cloid: "near-retry" }];
  expect(await live.runner.syncLive()).toEqual([]);
  expect(live.gateway.requests.map(({ request }) => request.action)).toEqual([
    expect.objectContaining({ kind: "order", triggerKind: "tp", size: "0.00011" }),
  ]);
});

it.each([
  { kind: "突破", option: "stop: 81000", marketClose: false },
  { kind: "突破限价", option: "stop: 81000, limit: 80000", marketClose: false, adjustOld: true },
  { kind: "限价", option: "limit: 88000", marketClose: true },
])("同 ID $kind 反手成交后才挂新方向的分档和止损", async ({ option, marketClose, adjustOld }) => {
  const live = await startLiveHarness(
    `
    if (n === 1) {
      strategy.entry("P", "long", { qty: 0.01, qty_type: "fixed" });
      strategy.exit("X", "P", { stop: 70000, take_profit_tiers: [{ limit: 90000, qty_percent: 50 }] });
    }
    if (n === 2) {
      strategy.exit("X", "P", { stop: 110000, take_profit_tiers: [{ limit: 75000, qty_percent: 50 }] });
      strategy.entry("P", "short", { qty: 0.01, qty_type: "fixed", ${option} });
      ${adjustOld ? "strategy.adjust_exits({ stop: 78000 });" : ""}
    }
  `,
    undefined,
    { maxDrawdownPct: "90" },
  );
  live.gateway.outcomes = [
    { status: "filled", oid: 1, cloid: "long", filledSize: "0.01", avgPx: "80000" },
    { status: "applied", orders: [{ oid: 2, cloid: null, role: "sl" }] },
    { status: "resting", oid: 3, cloid: "long-tp" },
  ];
  expect(await live.advance(1)).toEqual([]);
  live.accounts.position = "0.01";
  live.accounts.entryPrice = "80000";
  live.gateway.requests.length = 0;
  live.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "short" }];
  if (marketClose) {
    live.gateway.outcomes.unshift({
      status: "filled",
      oid: 4,
      cloid: "close",
      filledSize: "0.01",
      avgPx: "84000",
    });
  }
  if (adjustOld) {
    live.gateway.outcomes.push(
      { status: "applied", orders: [{ oid: 8, cloid: null, role: "sl" }] },
      { status: "applied" },
    );
  }
  expect(await live.advance(2)).toEqual([]);
  const actions = live.gateway.requests.map(({ request }) => request.action);
  expect(actions.filter((action) => action.kind === "position_tpsl")).toEqual(
    adjustOld ? [expect.objectContaining({ slTriggerPx: "78000" })] : [],
  );
  if (!marketClose) {
    expect(actions.filter((action) => action.kind === "cancel")).toEqual(
      adjustOld ? [expect.objectContaining({ oids: [2] })] : [],
    );
  }
  expect(live.view().account.position?.direction ?? null).toBe(marketClose ? null : "long");

  const minute = afterClose(2) + 60_000;
  live.at(minute);
  live.accounts.position = marketClose ? "0" : "0.01";
  live.accounts.orderStatuses = {
    short: { oid: 5, status: "open" },
    "long-tp": { oid: 3, status: marketClose ? "reduceOnlyCanceled" : "open" },
  };
  live.gateway.requests.length = 0;
  expect(await live.runner.syncLive()).toEqual([]);
  expect(live.gateway.requests).toEqual([]);

  live.at(minute + 60_000);
  live.accounts.position = "-0.01";
  live.accounts.entryPrice = "88000";
  live.accounts.orderStatuses["short"] = { oid: 5, status: "filled", remainingSize: "0" };
  live.accounts.orderStatuses["long-tp"] = { oid: 3, status: "reduceOnlyCanceled" };
  live.accounts.accountFills = [
    {
      oid: 5,
      tid: 5,
      coin: "BTC",
      px: "88000",
      sz: marketClose ? "0.01" : "0.02",
      side: "sell",
      startPosition: marketClose ? "0" : "0.01",
      time: minute + 20_000,
      fee: "0",
      builderFee: "0",
    },
  ];
  live.gateway.outcomes = [
    { status: "applied", orders: [{ oid: 6, cloid: null, role: "sl" }] },
    { status: "resting", oid: 7, cloid: "short-tp" },
  ];
  expect(await live.runner.syncLive()).toEqual([]);
  expect(live.view().account.position).toMatchObject({ direction: "short", size: "0.01" });
  expect(live.gateway.requests.map(({ request }) => request.action)).toEqual([
    expect.objectContaining({ kind: "position_tpsl", slTriggerPx: "110000" }),
    expect.objectContaining({
      kind: "order",
      side: "buy",
      triggerKind: "tp",
      triggerPx: "75000",
      size: "0.005",
    }),
  ]);
});
