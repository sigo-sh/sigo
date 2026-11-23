import { describe, expect, it, vi } from "vitest";

import { afterClose, createDeploymentHarness } from "./__fixtures__/deploymentHarness";
import { COUNT_PREFIX, startLiveHarness } from "./__fixtures__/liveDeploymentHarness";
import { deploymentView } from "./deployments";

const SOURCE = `
if (n === 1) {
  strategy.entry("old", "long", { qty: 0.01, qty_type: "fixed" });
  strategy.exit("old-stop", "old", { stop: 84600 });
}
if (n === 2) {
  strategy.entry("new", "short", { qty: 0.01, qty_type: "fixed", stop: 84500 });
  strategy.exit("new-stop", "new", { stop: 86000 });
}`;

async function withReversal(source = SOURCE) {
  const live = await startLiveHarness(source);
  live.gateway.outcomes = [
    { status: "filled", oid: 1, cloid: "old", filledSize: "0.01", avgPx: "85296" },
    { status: "applied", orders: [{ oid: 2, cloid: null, role: "sl" }] },
  ];
  await live.advance(1);
  live.accounts.position = "0.01";
  live.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "reversal" }];
  await live.advance(2);
  live.gateway.requests.length = 0;
  return live;
}

const MINUTE = afterClose(2) + 60_000;
const fill = (tid: number, oid: number, px: string, sz: string, time = MINUTE) => ({
  tid,
  oid,
  coin: "BTC",
  px,
  sz,
  side: "sell" as const,
  time,
  fee: "0.1",
  builderFee: "0.01",
});

describe("实盘突破反手与旧仓离场撞单", () => {
  it.each(["止损", "手动平仓"])("%s 先把旧仓平掉，分钟对账先挂净开仓再撤反手单", async (cause) => {
    const live = await withReversal();
    live.accounts.position = "0";
    live.accounts.accountFills = [
      cause === "止损"
        ? fill(1, 2, "84600", "0.01")
        : { ...fill(1, 99, "84600", "0.01"), startPosition: "0.01" },
    ];
    live.accounts.orderStatuses = { reversal: { oid: 5, status: "open" } };
    live.gateway.outcomes = [
      { status: "resting", oid: 6, cloid: "replacement" },
      { status: "applied" },
    ];
    live.at(MINUTE + 5_000);
    expect(await live.runner.syncLive()).toEqual([]);
    expect(live.gateway.requests.map(({ request }) => request.action)).toEqual([
      {
        kind: "order",
        coin: "BTC",
        side: "sell",
        size: "0.01",
        type: "ioc",
        limitPx: null,
        reduceOnly: false,
        triggerPx: "84500",
      },
      { kind: "cancel", coin: "BTC", oids: [5] },
    ]);
    expect(live.view().account.position).toBeNull();

    live.accounts.position = "-0.01";
    live.accounts.orderStatuses["replacement"] = { oid: 6, status: "filled" };
    live.accounts.accountFills.push(fill(2, 6, "84500", "0.01", MINUTE + 60_000));
    live.gateway.requests.length = 0;
    live.at(MINUTE + 65_000);
    expect(await live.runner.syncLive()).toEqual([]);
    expect(live.view().account.position).toMatchObject({ direction: "short", size: "0.01" });
    expect(live.gateway.requests.map(({ request }) => request.action)).toContainEqual({
      kind: "position_tpsl",
      coin: "BTC",
      tpTriggerPx: null,
      slTriggerPx: "86000",
    });
  });

  it.each([false, true])(
    "旧仓先离场、反手随后成交，减掉超量并补保护（同毫秒逆序 %s）",
    async (sameTime) => {
      const live = await withReversal();
      const paper = createDeploymentHarness();
      const simulation = await paper.start(`${COUNT_PREFIX}\n${SOURCE}`);
      await paper.advanceTo(afterClose(3));
      expect(deploymentView(paper.deps, simulation.id)?.account.position).toMatchObject({
        direction: "short",
        size: "0.01",
        entryId: "new",
      });

      live.accounts.position = "-0.02";
      live.accounts.orderStatuses = { reversal: { oid: 5, status: "filled" } };
      live.accounts.accountFills = [
        { ...fill(9, 2, "84600", "0.01"), startPosition: "0.01" },
        { ...fill(2, 5, "84500", "0.02", sameTime ? MINUTE : MINUTE + 1), startPosition: "0" },
      ];
      live.gateway.outcomes = [
        { status: "filled", oid: 6, cloid: "repair", filledSize: "0.01", avgPx: "84501" },
        { status: "applied", orders: [{ oid: 7, cloid: null, role: "sl" }] },
      ];
      live.at(MINUTE + 5_000);
      expect(await live.runner.syncLive()).toEqual([]);
      expect(live.gateway.requests.map(({ request }) => request.action)).toEqual([
        {
          kind: "order",
          coin: "BTC",
          side: "buy",
          size: "0.01",
          type: "ioc",
          limitPx: null,
          reduceOnly: true,
        },
        { kind: "position_tpsl", coin: "BTC", tpTriggerPx: null, slTriggerPx: "86000" },
      ]);
      expect(live.view().account.position).toMatchObject({
        direction: "short",
        size: "0.01",
        entryId: "new",
      });
      expect(live.view().events).toContainEqual(
        expect.objectContaining({
          kind: "fill",
          fill: expect.objectContaining({
            action: "close",
            size: "0.01",
            reason: "breakout_repair",
          }),
        }),
      );
      expect(live.view().deployment.status).toBe("running");
      expect(live.view().events.some(({ kind }) => kind === "position_drift")).toBe(false);

      await paper.advanceTo(afterClose(6));
      expect(deploymentView(paper.deps, simulation.id)?.events).toContainEqual(
        expect.objectContaining({
          kind: "fill",
          fill: expect.objectContaining({ orderId: "new-stop", action: "close", trigger: "stop" }),
        }),
      );
    },
  );

  it("撤旧失败后新旧突破同价同毫秒成交，按成交前仓位认领两单并纠正超量", async () => {
    const h = await withReversal();
    h.accounts.position = "0";
    h.accounts.accountFills = [{ ...fill(1, 2, "84600", "0.01"), startPosition: "0.01" }];
    h.accounts.orderStatuses = { reversal: { oid: 5, status: "open" } };
    h.gateway.outcomes = [
      { status: "resting", oid: 6, cloid: "replacement" },
      { status: "denied", reasons: ["connector_unavailable"] },
    ];
    h.at(MINUTE + 5_000);
    expect(await h.runner.syncLive()).toEqual([]);

    h.gateway.requests.length = 0;
    h.accounts.position = "-0.03";
    h.accounts.orderStatuses = {
      reversal: { oid: 5, status: "filled" },
      replacement: { oid: 6, status: "filled" },
    };
    h.accounts.accountFills.push(
      { ...fill(2, 5, "84500", "0.02", MINUTE + 60_000), startPosition: "-0.010" },
      { ...fill(9, 6, "84500", "0.01", MINUTE + 60_000), startPosition: "0.0" },
    );
    h.gateway.outcomes = [
      { status: "filled", oid: 7, cloid: "repair", filledSize: "0.02", avgPx: "84501" },
      { status: "applied", orders: [{ oid: 8, cloid: null, role: "sl" }] },
    ];
    h.at(MINUTE + 65_000);
    expect(await h.runner.syncLive()).toEqual([]);
    expect(h.gateway.requests.map(({ request }) => request.action)).toEqual([
      expect.objectContaining({ kind: "order", size: "0.02", side: "buy", reduceOnly: true }),
      { kind: "position_tpsl", coin: "BTC", tpTriggerPx: null, slTriggerPx: "86000" },
    ]);
    expect(h.view().account.position).toMatchObject({
      direction: "short",
      size: "0.01",
      entryId: "new",
    });
    expect(h.view().events.some(({ kind }) => kind === "position_drift")).toBe(false);
  });

  it.each([
    { status: "denied", reasons: ["exceeds_order_notional"] },
    { status: "denied", reasons: ["exceeds_daily_notional"] },
    { status: "rejected", cloid: null, reason: "below_min_notional" },
  ] as const)("净量改挂被持续拒绝时只通知一次，撤旧单失败只重试撤单（%j）", async (outcome) => {
    const h = await withReversal(SOURCE.replace("if (n === 2)", "if (n === 2 || n === 3)"));
    h.accounts.position = "0";
    h.accounts.accountFills = [{ ...fill(1, 2, "84600", "0.01"), startPosition: "0.01" }];
    h.accounts.orderStatuses = { reversal: { oid: 5, status: "open" } };
    h.gateway.outcomes = [
      outcome.status === "denied" ? { ...outcome, reasons: [...outcome.reasons] } : outcome,
      { status: "denied", reasons: ["delegation_rotating"] },
      { status: "applied" },
    ];
    for (const minute of [0, 1, 2]) {
      h.at(MINUTE + minute * 60_000 + 5_000);
      expect(await h.runner.syncLive()).toEqual([]);
    }
    expect(h.gateway.requests.map(({ request }) => request.action.kind)).toEqual([
      "order",
      "cancel",
      "cancel",
    ]);
    expect(h.notices.filter(({ kind }) => kind === "rejected_signal")).toHaveLength(1);
    expect(h.view().events.filter(({ kind }) => kind === "rejected_signal")).toHaveLength(1);
    h.gateway.requests.length = 0;
    h.gateway.outcomes = [{ status: "resting", oid: 7, cloid: "fresh-signal" }];
    await h.advance(3);
    expect(h.gateway.requests.map(({ request }) => request.action)).toEqual([
      expect.objectContaining({ kind: "order", size: "0.01", triggerPx: "84500" }),
    ]);
  });

  it("新单已受理而撤旧单失败，下一分钟只重试撤单", async () => {
    const h = await withReversal();
    h.accounts.position = "0";
    h.accounts.accountFills = [fill(1, 2, "84600", "0.01")];
    h.accounts.orderStatuses = { reversal: { oid: 5, status: "open" } };
    h.gateway.outcomes = [{ status: "resting", oid: 6, cloid: "replacement" }];
    const submit = h.gateway.submit.bind(h.gateway);
    vi.spyOn(h.gateway, "submit").mockImplementation(async (owner, request) => {
      if (request.action.kind === "cancel") throw new Error("cancel transport");
      return submit(owner, request);
    });
    h.at(MINUTE + 5_000);
    expect(await h.runner.syncLive()).toHaveLength(1);
    vi.restoreAllMocks();
    h.gateway.requests.length = 0;
    h.accounts.orderStatuses["replacement"] = { oid: 6, status: "open" };
    h.at(MINUTE + 65_000);
    expect(await h.runner.syncLive()).toEqual([]);
    expect(h.gateway.requests.map(({ request }) => request.action)).toEqual([
      { kind: "cancel", coin: "BTC", oids: [5] },
    ]);
  });

  it("修正 IOC 部分成交后，同一分钟重入不重记，下一分钟仅减剩余超量", async () => {
    const h = await withReversal();
    h.accounts.position = "-0.02";
    h.accounts.orderStatuses = { reversal: { oid: 5, status: "filled" } };
    h.accounts.accountFills = [
      fill(1, 2, "84600", "0.01"),
      { ...fill(2, 5, "84500", "0.02", MINUTE + 1), startPosition: "0" },
    ];
    h.gateway.outcomes = [
      { status: "partially_filled", oid: 6, cloid: "partial", filledSize: "0.005", avgPx: "84501" },
      { status: "applied", orders: [{ oid: 7, cloid: null, role: "sl" }] },
    ];
    h.at(MINUTE + 5_000);
    expect(await h.runner.syncLive()).toEqual([]);
    expect(h.view().account.position?.size).toBe("0.015");

    h.accounts.position = "-0.015";
    h.gateway.requests.length = 0;
    h.at(MINUTE + 20_000);
    expect(await h.runner.syncLive()).toEqual([]);
    expect(h.gateway.requests).toEqual([]);

    h.gateway.outcomes = [
      { status: "filled", oid: 8, cloid: "rest", filledSize: "0.005", avgPx: "84502" },
    ];
    h.at(MINUTE + 65_000);
    expect(await h.runner.syncLive()).toEqual([]);
    expect(h.gateway.requests.map(({ request }) => request.action)).toEqual([
      {
        kind: "order",
        coin: "BTC",
        side: "buy",
        size: "0.005",
        type: "ioc",
        limitPx: null,
        reduceOnly: true,
      },
    ]);
    expect(h.view().account.position?.size).toBe("0.01");
  });
});
