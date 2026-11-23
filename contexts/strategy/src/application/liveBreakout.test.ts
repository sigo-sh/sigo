import { describe, expect, it } from "vitest";

import { BREAKOUT_UNAVAILABLE } from "../domain/live/write";
import { afterClose, createDeploymentHarness } from "./__fixtures__/deploymentHarness";
import { COUNT_PREFIX, startLiveHarness } from "./__fixtures__/liveDeploymentHarness";
import { deploymentView } from "./deployments";

describe("实盘突破挂单", () => {
  it.each([
    { old: "long", next: "short", stop: 84_500, side: "sell", oldSize: "0.01", newSize: "-0.01" },
    { old: "short", next: "long", stop: 85_000, side: "buy", oldSize: "-0.01", newSize: "0.01" },
  ] as const)(
    "模拟与实盘都在到达触发价时 $old → $next 反手",
    async ({ old, next, stop, side, oldSize, newSize }) => {
      const source = `
      if (n === 1) strategy.entry("old", "${old}", { qty: 0.01, qty_type: "fixed" });
      if (n === 2) strategy.entry("new", "${next}", { qty: 0.01, qty_type: "fixed", stop: ${stop} });
    `;
      const paper = createDeploymentHarness();
      const simulated = await paper.start(`${COUNT_PREFIX}\n${source}`);
      const live = await startLiveHarness(source);
      live.gateway.outcomes = [
        { status: "filled", oid: 1, cloid: "old", filledSize: "0.01", avgPx: "85296" },
      ];
      await live.advance(1);
      live.accounts.position = oldSize;
      live.gateway.requests.length = 0;

      live.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "breakout" }];
      await live.advance(2);
      await paper.advanceTo(afterClose(2));
      expect(deploymentView(paper.deps, simulated.id)?.account.position?.direction).toBe(old);
      expect(live.view().account.position?.direction).toBe(old);
      expect(
        live.gateway.requests
          .map(({ request }) => request.action)
          .filter((action) => action.kind === "order"),
      ).toEqual([
        expect.objectContaining({
          side,
          size: "0.02",
          reversalSize: "0.01",
          reduceOnly: false,
          triggerPx: String(stop),
        }),
      ]);

      live.accounts.position = newSize;
      live.accounts.accountFills = [
        {
          tid: 5,
          oid: 5,
          coin: "BTC",
          px: String(stop),
          sz: "0.02",
          side,
          time: afterClose(2) + 60_000,
          fee: "0.3",
          builderFee: "0.03",
        },
      ];
      live.at(afterClose(2) + 65_000);
      expect(await live.runner.syncLive()).toEqual([]);
      await paper.advanceTo(afterClose(3));
      const legs = [
        { action: "close", size: "0.01" },
        { action: "open", size: "0.01" },
      ];
      for (const view of [live.view(), deploymentView(paper.deps, simulated.id)]) {
        expect(view?.account.position).toMatchObject({
          direction: next,
          size: "0.01",
          entryPrice: String(stop),
        });
        expect(
          view?.events
            .flatMap((event) =>
              event.kind === "fill" && event.fill.trigger === "breakout"
                ? [{ action: event.fill.action, size: event.fill.size }]
                : [],
            )
            .reverse(),
        ).toEqual(legs);
      }
    },
  );

  it.each(["同根", "跨根"])("%s 双向突破只认首张成交，实盘对账撤另一张", async (when) => {
    const source = `if (n === 1) {
      strategy.entry("long", "long", { stop: 86000, qty: 0.01, qty_type: "fixed" });
    }
    if (n === ${when === "同根" ? 1 : 2}) {
      strategy.entry("short", "short", { stop: ${when === "同根" ? 85000 : 84500}, qty: 0.01, qty_type: "fixed" });
    }`;
    const paper = createDeploymentHarness();
    const simulated = await paper.start(`${COUNT_PREFIX}\n${source}`);
    const live = await startLiveHarness(source);
    live.gateway.outcomes = [
      { status: "resting", oid: 5, cloid: "long" },
      { status: "resting", oid: 6, cloid: "short" },
    ];
    await live.advance(1);
    if (when === "跨根") await live.advance(2);
    else await paper.advanceTo(afterClose(3));
    live.gateway.requests.length = 0;
    live.accounts.orderStatuses = {
      long: { oid: 5, status: "filled" },
      short: { oid: 6, status: "triggered" },
    };
    live.accounts.position = "0.01";
    live.accounts.accountFills = [
      {
        tid: 5,
        oid: 5,
        coin: "BTC",
        px: "86000",
        sz: "0.01",
        side: "buy",
        time: afterClose(when === "同根" ? 1 : 2) + 60_000,
        fee: "0",
        builderFee: "0",
      },
    ];
    live.at(afterClose(when === "同根" ? 1 : 2) + 65_000);
    expect(await live.runner.syncLive()).toEqual([]);
    expect(live.gateway.requests[0]?.request.action).toEqual({
      kind: "cancel",
      coin: "BTC",
      oids: [6],
    });
    expect(live.view().account.position).toEqual(
      expect.objectContaining({ direction: "long", entryId: "long" }),
    );
    if (when === "同根")
      expect(deploymentView(paper.deps, simulated.id)?.account.position).toEqual(
        expect.objectContaining({ direction: "long", entryId: "long" }),
      );
  });

  it("跨根同向异 ID，首张成交后撤掉其他突破入场单", async () => {
    const h = await startLiveHarness(`
      if (n === 1) strategy.entry("first", "long", { stop: 86000, qty: 0.01, qty_type: "fixed" });
      if (n === 2) strategy.entry("other", "long", { stop: 86400, qty: 0.01, qty_type: "fixed" });
    `);
    h.gateway.outcomes = [
      { status: "resting", oid: 5, cloid: "first" },
      { status: "resting", oid: 6, cloid: "other" },
    ];
    await h.advance(1);
    await h.advance(2);
    h.gateway.requests.length = 0;
    h.accounts.position = "0.005";
    h.accounts.orderStatuses = {
      first: { oid: 5, status: "triggered", remainingSize: "0.005" },
      other: { oid: 6, status: "open" },
    };
    const time = afterClose(2) + 60_000;
    h.accounts.accountFills = [
      {
        tid: 5,
        oid: 5,
        coin: "BTC",
        px: "86000",
        sz: "0.005",
        side: "buy",
        startPosition: "0",
        time,
        fee: "0",
        builderFee: "0",
      },
    ];
    h.at(time + 5_000);
    expect(await h.runner.syncLive()).toEqual([]);
    expect(
      h.gateway.requests
        .map(({ request }) => request.action)
        .filter(({ kind }) => kind === "cancel"),
    ).toEqual([{ kind: "cancel", coin: "BTC", oids: [6] }]);
    expect(h.view().account.position).toMatchObject({
      direction: "long",
      size: "0.005",
      entryId: "first",
    });
  });

  it("已触发的限价挂单只有出现新成交量才拉成交明细", async () => {
    const h = await startLiveHarness(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', stop: 86000, limit: 85200 });",
    );
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "entry" }];
    await h.advance(1);
    const time = afterClose(1) + 60_000;
    h.accounts.calls.length = 0;
    h.accounts.orderStatuses = { entry: { oid: 5, status: "triggered", remainingSize: "0.01" } };
    h.at(time);
    expect(await h.runner.syncLive()).toEqual([]);
    expect(h.accounts.calls.some(({ method }) => method === "fills")).toBe(false);
    h.accounts.orderStatuses["entry"] = { oid: 5, status: "triggered", remainingSize: "0.005" };
    h.at(time + 60_000);
    expect(await h.runner.syncLive()).toEqual([]);
    expect(h.accounts.calls.some(({ method }) => method === "fills")).toBe(true);
  });

  it("旧单在重挂前已经消失，继续挂同 id 的新单", async () => {
    const h = await startLiveHarness("strategy.entry('L', 'long', { stop: 86000 });");
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "entry" }];
    await h.advance(1);
    h.gateway.requests.length = 0;
    h.gateway.outcomes = [
      { status: "denied", reasons: ["order_not_open"] },
      { status: "resting", oid: 6, cloid: "next" },
    ];
    await h.advance(2);
    expect(h.gateway.requests.map(({ request }) => request.action.kind)).toEqual([
      "cancel",
      "order",
    ]);
    expect(h.view().events.filter(({ kind }) => kind === "rejected_signal")).toEqual([]);
  });

  it.each(["canceled", "filled", "rejected", "triggered"])(
    "分钟对账后同 id 重挂，交易所状态 %s 决定是否先撤",
    async (status) => {
      const h = await startLiveHarness(
        "if (n <= 2) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', stop: 86000 });",
      );
      h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "entry" }];
      await h.advance(1);
      h.accounts.orderStatuses = { entry: { oid: 5, status } };
      if (status === "filled") {
        h.accounts.position = "0.01";
        h.accounts.accountFills = [
          {
            tid: 1,
            oid: 5,
            coin: "BTC",
            px: "86000",
            sz: "0.01",
            side: "buy",
            time: afterClose(1) + 60_000,
            fee: "0",
            builderFee: "0",
          },
        ];
      }
      h.at(afterClose(1) + 65_000);
      expect(await h.runner.syncLive()).toEqual([]);
      h.gateway.requests.length = 0;
      h.gateway.outcomes = [
        ...(status === "triggered" ? [{ status: "applied" } as const] : []),
        { status: "resting", oid: 6, cloid: "next" },
      ];
      await h.advance(2);
      expect(h.gateway.requests.map(({ request }) => request.action.kind)).toEqual(
        status === "triggered" ? ["cancel", "order"] : status === "filled" ? [] : ["order"],
      );
    },
  );

  it("突破限价部分成交后交易所撤余量，暂停不会再撤旧单", async () => {
    const h = await startLiveHarness(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', stop: 86000, limit: 85200 });",
    );
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "entry" }];
    await h.advance(1);
    const time = afterClose(1) + 60_000;
    h.accounts.position = "0.005";
    h.accounts.orderStatuses = { entry: { oid: 5, status: "canceled" } };
    h.accounts.accountFills = [
      {
        tid: 1,
        oid: 5,
        coin: "BTC",
        px: "85200",
        sz: "0.005",
        side: "buy",
        time,
        fee: "0.2",
        builderFee: "0.03",
      },
    ];
    h.at(time + 5_000);
    expect(await h.runner.syncLive()).toEqual([]);
    expect(h.view().account.position?.size).toBe("0.005");
    h.gateway.requests.length = 0;
    expect(await h.runner.pause(h.id)).toMatchObject({ ok: true });
    expect(h.gateway.requests).toEqual([]);
  });

  it("已越价 IOC 回执等 HL 成交明细，并阻止当根再挂对手单", async () => {
    const h = await startLiveHarness(`if (n === 1) {
      strategy.entry("long", "long", { stop: 84000, qty: 0.01, qty_type: "fixed" });
      strategy.entry("short", "short", { stop: 84000, qty: 0.01, qty_type: "fixed" });
    }`);
    h.gateway.outcomes = [
      {
        status: "filled",
        oid: 5,
        cloid: "entry",
        filledSize: "0.01",
        avgPx: "85296",
        breakoutFallback: "trigger_already_crossed",
      },
    ];
    await h.advance(1);
    expect(h.gateway.requests.map(({ request }) => request.action.kind)).toEqual(["order"]);
    expect(h.view().events).toContainEqual(
      expect.objectContaining({
        kind: "live_write",
        outcome: expect.objectContaining({ breakoutFallback: "trigger_already_crossed" }),
      }),
    );
    const time = afterClose(1) + 60_000;
    h.accounts.position = "0.01";
    h.accounts.accountFills = [
      {
        tid: 1,
        oid: 5,
        coin: "BTC",
        px: "85296",
        sz: "0.01",
        side: "buy",
        time,
        fee: "0.2",
        builderFee: "0.03",
      },
    ];
    h.at(time + 5_000);
    expect(await h.runner.syncLive()).toEqual([]);
    expect(h.view().account.position).toMatchObject({ direction: "long", size: "0.01" });
    expect(h.view().events).toContainEqual(
      expect.objectContaining({
        kind: "fill",
        fill: expect.objectContaining({ trigger: "breakout", hlFee: "0.17", builderFee: "0.03" }),
      }),
    );
  });

  it("不能合法提交突破单的专用原因不触发连拒暂停", async () => {
    const h = await startLiveHarness("strategy.entry('L', 'long', { stop: 86000 });");
    h.gateway.outcome = { status: "denied", reasons: [BREAKOUT_UNAVAILABLE] };
    for (const bar of [1, 2, 3]) await h.advance(bar);
    expect(h.view().deployment.status).toBe("running");
    expect(h.view().events.filter((event) => event.kind === "rejected_signal")).toHaveLength(3);
  });
});
