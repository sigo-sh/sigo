import { describe, expect, it, vi } from "vitest";

import { afterClose, H4, LAST_WARM_BAR } from "./__fixtures__/deploymentHarness";
import { COUNT_PREFIX, startLiveHarness } from "./__fixtures__/liveDeploymentHarness";
import type { LiveWriteOutcome } from "./deployment/live/liveTrading";

describe("实盘生命周期（SIGLA-2047）：SQLite + fake Bot + fake HL 账户", () => {
  it("暂停：撤掉未成交的开仓单，不再求值发单", async () => {
    const h = await startLiveHarness(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 }); if (n === 2) strategy.entry('L2', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
    await h.advance(1);
    h.gateway.requests.length = 0;
    const pausedAt = afterClose(1) + 30_000;
    h.at(pausedAt);

    const result = await h.runner.pause(h.id);

    expect(result).toMatchObject({
      ok: true,
      deployment: { status: "paused", pauseReason: "user" },
    });
    expect(h.gateway.requests.map(({ request }) => request)).toEqual([
      expect.objectContaining({
        key: { barOpenTime: pausedAt, seq: 0, source: "lifecycle" },
        action: { kind: "cancel", coin: "BTC", oids: [5] },
      }),
    ]);
    expect(h.snapshot().live?.ledger.orders).toEqual([]);
    expect(h.view().events.find((event) => event.kind === "paused")).toEqual({
      kind: "paused",
      time: pausedAt,
      reason: "user",
    });

    h.gateway.requests.length = 0;
    const step = vi.spyOn(h.deps.sandbox, "step");
    await h.advance(2);
    expect(step).not.toHaveBeenCalled();
    expect(h.gateway.requests).toEqual([]);
  });

  it("恢复只接受手机会话；恢复后从下一根收盘继续，暂停期间的几根不补发单", async () => {
    const h = await startLiveHarness(
      "if (n === 2 || n === 3) strategy.entry('P', 'long', { qty: 0.01, qty_type: 'fixed' }); if (n === 4) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    await h.advance(1);
    await h.runner.pause(h.id);
    await h.advance(2);
    await h.advance(3);
    h.at(afterClose(3) + 30_000);

    expect(await h.runner.resume(h.id, "web")).toEqual({ ok: false, error: "phone_only" });
    expect(await h.runner.resume(h.id)).toEqual({ ok: false, error: "phone_only" });
    expect(h.view().deployment.status).toBe("paused");

    const resumed = await h.runner.resume(h.id, "mobile");

    expect(resumed).toMatchObject({
      ok: true,
      deployment: { status: "running", pauseReason: null, cursor: LAST_WARM_BAR + 3 * H4 },
    });
    expect(h.gateway.requests).toEqual([]);
    await h.advance(4);
    expect(h.gateway.requests.map(({ request }) => request)).toEqual([
      expect.objectContaining({
        key: { barOpenTime: LAST_WARM_BAR + 4 * H4, seq: 0 },
        action: expect.objectContaining({ kind: "order", side: "buy", size: "0.01" }),
      }),
    ]);
  });

  it("换版本只接受手机会话：撤掉未成交的开仓单，换上新版本的信号状态", async () => {
    const h = await startLiveHarness(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 });",
    );
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
    await h.advance(1);
    h.gateway.requests.length = 0;
    const next = h.version(
      `${COUNT_PREFIX}\nif (n === 2) strategy.entry('N', 'short', { qty: 0.01, qty_type: 'fixed' });`,
    );
    const from = h.view().deployment.versionId;
    const switchedAt = afterClose(1) + 30_000;
    h.at(switchedAt);

    expect(await h.runner.switchVersion(h.id, next, "web")).toEqual({
      ok: false,
      error: "phone_only",
    });
    expect(h.gateway.requests).toEqual([]);

    expect(await h.runner.switchVersion(h.id, next, "mobile")).toMatchObject({
      ok: true,
      deployment: { status: "running", versionId: next },
    });
    expect(h.gateway.requests.map(({ request }) => request)).toEqual([
      expect.objectContaining({
        key: { barOpenTime: switchedAt, seq: 0, source: "lifecycle" },
        action: { kind: "cancel", coin: "BTC", oids: [5] },
      }),
    ]);
    expect(h.snapshot().live?.ledger.orders).toEqual([]);
    expect(h.view().events.find((event) => event.kind === "version_switched")).toEqual({
      kind: "version_switched",
      time: switchedAt,
      from,
      to: next,
    });

    h.gateway.requests.length = 0;
    await h.advance(2);
    expect(h.gateway.requests.map(({ request }) => request.action)).toEqual([
      expect.objectContaining({ kind: "order", side: "sell", size: "0.01" }),
    ]);
  });

  it("停止（默认平仓）：先对账、撤开仓单，市价只减仓平掉，平干净后撤掉追踪止损；部署停止，不推平仓", async () => {
    const h = await startLiveHarness(
      "if (n === 1) { strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); strategy.exit('bracket', 'L', { stop: 70000 }); strategy.exit('trail', 'L', { trail_offset: 1000 }); }",
    );
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "85000", fee: "0.2" },
      { status: "applied", orders: [{ oid: 10, cloid: null, role: "sl" }] },
      { status: "applied", orders: [{ oid: 11, cloid: null, role: "trailing" }] },
    ];
    await h.advance(1);
    h.gateway.requests.length = 0;
    h.accounts.position = "0.01";
    h.accounts.calls.length = 0;
    const noticesBefore = h.notices.length;
    const stoppedAt = afterClose(1) + 30_000;
    h.at(stoppedAt);
    h.gateway.outcomes = [
      { status: "filled", cloid: "c2", oid: 2, filledSize: "0.01", avgPx: "86000", fee: "0.3" },
    ];

    const result = await h.runner.stop(h.id);

    expect(result).toMatchObject({
      ok: true,
      deployment: { status: "stopped", stopReason: "user", stoppedAt, nextRunAt: null },
    });
    expect(h.accounts.calls.map((call) => call.method)).toEqual(["fills", "funding"]);
    expect(h.gateway.requests.map(({ request }) => request)).toEqual([
      expect.objectContaining({
        key: { barOpenTime: stoppedAt, seq: 0, source: "lifecycle" },
        action: {
          kind: "order",
          coin: "BTC",
          side: "sell",
          size: "0.01",
          type: "ioc",
          limitPx: null,
          reduceOnly: true,
        },
      }),
      expect.objectContaining({
        key: { barOpenTime: stoppedAt, seq: 1, source: "lifecycle" },
        action: { kind: "cancel", coin: "BTC", oids: [11] },
      }),
    ]);
    expect(h.snapshot().live?.ledger).toMatchObject({
      position: null,
      orders: [],
      realizedPnl: "10",
    });
    expect(h.view().events.find((event) => event.kind === "trade")).toMatchObject({
      trade: { exitOrderId: "deployment_stop", exitPrice: "86000" },
    });
    expect(h.notices).toHaveLength(noticesBefore);
  });

  it.each<[string, LiveWriteOutcome, string]>([
    ["被风控闸拒", { status: "denied", reasons: ["kill_switch"] }, "0.01"],
    [
      "只成交一部分",
      { status: "partially_filled", cloid: "c2", oid: 2, filledSize: "0.004", avgPx: "86000" },
      "0.006",
    ],
  ])(
    "平仓并停止但%s：不停止、返回 close_failed，离场单留在交易所继续保护剩下的仓位",
    async (_, outcome, left) => {
      const h = await startLiveHarness(
        "if (n === 1) { strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); strategy.exit('bracket', 'L', { stop: 70000 }); strategy.exit('trail', 'L', { trail_offset: 1000 }); }",
      );
      h.gateway.outcomes = [
        { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "85000", fee: "0.2" },
        { status: "applied", orders: [{ oid: 10, cloid: null, role: "sl" }] },
        { status: "applied", orders: [{ oid: 11, cloid: null, role: "trailing" }] },
      ];
      await h.advance(1);
      h.gateway.requests.length = 0;
      h.accounts.position = "0.01";
      const noticesBefore = h.notices.length;
      h.at(afterClose(1) + 30_000);
      h.gateway.outcomes = [outcome];

      expect(await h.runner.stop(h.id, "close")).toEqual({ ok: false, error: "close_failed" });

      expect(h.gateway.requests.map(({ request }) => request.action.kind)).toEqual(["order"]);
      expect(h.view().deployment).toMatchObject({ status: "running", stopReason: null });
      expect(h.snapshot().live?.ledger).toMatchObject({
        position: { size: left },
        orders: [
          { oid: 10, role: "sl" },
          { oid: 11, role: "trailing" },
        ],
      });
      expect(h.notices).toHaveLength(noticesBefore);
    },
  );

  it("停止并保留持仓：只撤未成交的开仓单，仓位和离场单交给所有者", async () => {
    const h = await startLiveHarness(
      "if (n === 1) { strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); strategy.exit('bracket', 'L', { stop: 70000 }); } if (n === 2) strategy.entry('S', 'short', { qty: 0.01, qty_type: 'fixed', limit: 90000 });",
    );
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "85000", fee: "0.2" },
      { status: "applied", orders: [{ oid: 10, cloid: null, role: "sl" }] },
    ];
    await h.advance(1);
    h.accounts.position = "0.01";
    h.gateway.requests.length = 0;
    const kept = await h.runner.stop(h.id, "keep");

    expect(kept).toMatchObject({ ok: true, deployment: { status: "stopped", stopReason: "user" } });
    expect(h.gateway.requests).toEqual([]);
    expect(h.snapshot().live?.ledger).toMatchObject({
      position: { entryId: "L", size: "0.01" },
      orders: [{ oid: 10, role: "sl" }],
    });
  });

  it("停止并保留持仓时挂着限价开仓单：撤掉，不发平仓", async () => {
    const h = await startLiveHarness(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 });",
    );
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
    await h.advance(1);
    h.gateway.requests.length = 0;
    const stoppedAt = afterClose(1) + 30_000;
    h.at(stoppedAt);

    expect(await h.runner.stop(h.id, "keep")).toMatchObject({
      ok: true,
      deployment: { status: "stopped" },
    });
    expect(h.gateway.requests.map(({ request }) => request)).toEqual([
      expect.objectContaining({
        key: { barOpenTime: stoppedAt, seq: 0, source: "lifecycle" },
        action: { kind: "cancel", coin: "BTC", oids: [5] },
      }),
    ]);
    expect(h.snapshot().live?.ledger.orders).toEqual([]);
  });

  it("回撤上限：收盘对完账、跑脚本之前按收盘价算权益，回撤到上限就市价平仓、停止并推送，这根不再求值", async () => {
    const h = await startLiveHarness(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); if (n === 2) strategy.entry('S', 'short', { qty: 0.01, qty_type: 'fixed' });",
    );
    // 开仓价远高于行情：收盘权益约 1000 − (150000 − 收盘价) × 0.01，回撤远超默认的 30%
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "150000", fee: "0.2" },
    ];
    await h.advance(1);
    h.gateway.requests.length = 0;
    h.accounts.position = "0.01";
    h.gateway.outcomes = [
      { status: "filled", cloid: "c2", oid: 2, filledSize: "0.01", avgPx: "84000", fee: "0.3" },
    ];
    const step = vi.spyOn(h.deps.sandbox, "step");

    await h.advance(2);

    expect(step).not.toHaveBeenCalled();
    expect(h.gateway.requests.map(({ request }) => request)).toEqual([
      expect.objectContaining({
        key: { barOpenTime: afterClose(2), seq: 0, source: "lifecycle" },
        action: expect.objectContaining({
          kind: "order",
          side: "sell",
          size: "0.01",
          reduceOnly: true,
        }),
      }),
    ]);
    expect(h.view().deployment).toMatchObject({
      status: "stopped",
      stopReason: "drawdown",
      stoppedAt: afterClose(2),
      nextRunAt: null,
    });
    expect(h.snapshot().live?.ledger.position).toBeNull();
    expect(h.notices.map((notice) => notice.kind)).toContain("stopped_drawdown");
    expect(h.notices.map((notice) => notice.kind)).not.toContain("live_closed");
  });

  it("回撤上限触发但平仓被拒：照样停止，剩下的仓位连同交易所上的离场单交给所有者", async () => {
    const h = await startLiveHarness(
      "if (n === 1) { strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); strategy.exit('bracket', 'L', { stop: 70000 }); }",
    );
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "150000", fee: "0.2" },
      { status: "applied", orders: [{ oid: 10, cloid: null, role: "sl" }] },
    ];
    await h.advance(1);
    h.accounts.position = "0.01";
    h.gateway.outcomes = [
      {
        status: "rejected",
        cloid: "c2",
        reason: "Order price cannot be more than 80% away from the reference price",
      },
    ];

    await h.advance(2);

    expect(h.view().deployment).toMatchObject({ status: "stopped", stopReason: "drawdown" });
    expect(h.snapshot().live?.ledger).toMatchObject({
      position: { entryId: "L", size: "0.01" },
      orders: [{ oid: 10, role: "sl" }],
    });
    expect(h.notices.map((notice) => notice.kind)).toContain("stopped_drawdown");
    expect(h.notices.map((notice) => notice.kind)).not.toContain("rejected_signal");
  });

  it("换版本后旧离场单继续保护当前仓位：新版本首次收盘没再声明也不撤", async () => {
    const h = await startLiveHarness(
      "if (n === 1) { strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); strategy.exit('bracket', 'L', { stop: 70000 }); }",
    );
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "85000", fee: "0.2" },
      { status: "applied", orders: [{ oid: 10, cloid: null, role: "sl" }] },
    ];
    await h.advance(1);
    h.accounts.position = "0.01";
    const next = h.version(`${COUNT_PREFIX}\n`);
    h.at(afterClose(1) + 30_000);
    await h.runner.switchVersion(h.id, next, "mobile");
    h.gateway.requests.length = 0;

    await h.advance(2);

    expect(h.gateway.requests).toEqual([]);
    expect(h.snapshot().live?.ledger).toMatchObject({
      position: { entryId: "L" },
      orders: [{ oid: 10, role: "sl" }],
      exits: [expect.objectContaining({ id: "bracket", fromEntry: "L", stop: 70000 })],
    });
  });

  it("恢复时最近收盘那根还没进归档：之后补上的那根只推进脚本状态、不下单，从下一根收盘继续", async () => {
    const h = await startLiveHarness(
      "if (n === 3) strategy.entry('P', 'long', { qty: 0.01, qty_type: 'fixed' }); if (n === 4) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    await h.advance(1);
    await h.runner.pause(h.id);
    await h.advance(2);
    // 第 3 根刚收盘，采集还没收录它
    h.at(afterClose(3) - 5_000);
    h.publish(afterClose(2));
    expect(await h.runner.resume(h.id, "mobile")).toMatchObject({ ok: true });
    h.gateway.requests.length = 0;

    h.at(afterClose(3) + 30_000);
    h.publish(afterClose(3));
    await h.runner.advance();
    expect(h.gateway.requests).toEqual([]);
    expect(h.view().deployment.cursor).toBe(LAST_WARM_BAR + 3 * H4);

    await h.advance(4);
    expect(h.gateway.requests.map(({ request }) => request.key)).toEqual([
      { barOpenTime: LAST_WARM_BAR + 4 * H4, seq: 0 },
    ]);
  });

  it.each(["close", "keep"] as const)(
    "停止（%s）时撤开仓单被拒：不停止、返回 cancel_failed，开仓单还记在账上",
    async (position) => {
      const h = await startLiveHarness(
        "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 });",
      );
      h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
      await h.advance(1);
      h.at(afterClose(1) + 30_000);
      h.gateway.outcomes = [{ status: "denied", reasons: ["kill_switch"] }];

      expect(await h.runner.stop(h.id, position)).toEqual({ ok: false, error: "cancel_failed" });

      expect(h.view().deployment.status).toBe("running");
      expect(h.snapshot().live?.ledger.orders).toEqual([
        expect.objectContaining({ oid: 5, role: "entry" }),
      ]);
    },
  );

  it("暂停中照样判回撤上限：每根收盘只对账、判回撤，不跑脚本；触线就平仓、停止并推送", async () => {
    const h = await startLiveHarness(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "150000", fee: "0.2" },
    ];
    await h.advance(1);
    h.accounts.position = "0.01";
    await h.runner.pause(h.id);
    h.gateway.requests.length = 0;
    h.gateway.outcomes = [
      { status: "filled", cloid: "c2", oid: 2, filledSize: "0.01", avgPx: "84000", fee: "0.3" },
    ];
    const step = vi.spyOn(h.deps.sandbox, "step");

    await h.advance(2);

    expect(step).not.toHaveBeenCalled();
    expect(h.gateway.requests.map(({ request }) => request.action)).toEqual([
      expect.objectContaining({ kind: "order", side: "sell", size: "0.01", reduceOnly: true }),
    ]);
    expect(h.view().deployment).toMatchObject({ status: "stopped", stopReason: "drawdown" });
    expect(h.notices.map((notice) => notice.kind)).toContain("stopped_drawdown");
  });

  it("暂停中没触线：只往前记游标，不跑脚本、不发单，仍是暂停", async () => {
    const h = await startLiveHarness(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "85000", fee: "0.2" },
    ];
    await h.advance(1);
    h.accounts.position = "0.01";
    await h.runner.pause(h.id);
    h.gateway.requests.length = 0;
    const step = vi.spyOn(h.deps.sandbox, "step");

    await h.advance(2);

    expect(step).not.toHaveBeenCalled();
    expect(h.gateway.requests).toEqual([]);
    expect(h.view().deployment).toMatchObject({
      status: "paused",
      cursor: LAST_WARM_BAR + 2 * H4,
      nextRunAt: afterClose(3),
    });
  });

  it("静音的实盘部署只压开仓、平仓、部分成交：脚本出错照常推", async () => {
    const h = await startLiveHarness("if (n === 1) throw new Error('bad');");
    await h.runner.mute(h.id, true);

    await h.advance(1);

    expect(h.notices.map((notice) => notice.kind)).toEqual(["error"]);
  });
});
