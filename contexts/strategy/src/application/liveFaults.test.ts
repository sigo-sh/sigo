import { describe, expect, it } from "vitest";

import { afterClose, H4, LAST_WARM_BAR } from "./__fixtures__/deploymentHarness";
import { startLiveHarnessWithoutSafetyStop } from "./__fixtures__/liveDeploymentHarness";

type LiveHarness = Awaited<ReturnType<typeof startLiveHarnessWithoutSafetyStop>>;

/** 第 k 根交易根的收盘价（从样例归档里读）：按收盘价挑出错的根（脚本出错那根的 state 不保存，不能靠计数）。 */
async function closeOf(h: LiveHarness, k: number) {
  const bar = LAST_WARM_BAR + k * H4;
  const close = (await h.deps.archive.candles("BTC", "4h", bar, bar + H4)).rows[0]?.close;
  if (close === undefined) throw new Error(`no bar ${k}`);
  return close;
}

/** 收盘价是这几根之一时脚本出错。 */
async function failingOn(h: LiveHarness, bars: readonly number[]) {
  const closes = await Promise.all(bars.map((k) => closeOf(h, k)));
  return `if ([${closes.join(", ")}].includes(close.at(0))) throw new Error('boom');`;
}

describe("实盘出错与连续拒单（SIGLA-2049）：SQLite + fake Bot + fake HL 账户", () => {
  it("脚本连续 3 根出错：暂停（原因 errors），撤掉未成交的开仓单，推「出错暂停」；中间成功一根清零", async () => {
    const probe = await startLiveHarnessWithoutSafetyStop("");
    const h = await startLiveHarnessWithoutSafetyStop(
      `if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 }); ${await failingOn(probe, [2, 4, 5, 6])}`,
    );
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
    for (const k of [1, 2, 3, 4, 5]) await h.advance(k);
    expect(h.view().deployment).toMatchObject({ status: "running", consecutiveErrors: 2 });
    h.gateway.requests.length = 0;

    await h.advance(6);

    expect(h.view().deployment).toMatchObject({ status: "paused", pauseReason: "errors" });
    expect(h.gateway.requests.map(({ request }) => request.action)).toEqual([
      { kind: "cancel", coin: "BTC", oids: [5] },
    ]);
    expect(h.notices.map((notice) => notice.kind)).toContain("paused_errors");
  });

  it("收盘下单连续 3 次被拒（风控闸拒或 HL 拒）：暂停（原因 rejections），每次照推「被拒」，再推「连续被拒暂停」", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(
      "if (strategy.position_size === 0) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    h.gateway.outcomes = [
      { status: "denied", reasons: ["max_daily_notional"] },
      { status: "rejected", cloid: "c2", reason: "Insufficient margin to place order." },
      { status: "denied", reasons: ["max_daily_notional"] },
    ];

    for (const k of [1, 2, 3]) await h.advance(k);

    expect(h.view().deployment).toMatchObject({ status: "paused", pauseReason: "rejections" });
    expect(h.notices.map((notice) => notice.kind)).toEqual([
      "rejected_signal",
      "rejected_signal",
      "rejected_signal",
      "paused_rejections",
    ]);
  });

  it("被拒之间成功一次就清零：之后再被拒两次不暂停", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(
      "if (strategy.position_size === 0) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); else strategy.close('L');",
    );
    h.gateway.outcomes = [
      { status: "denied", reasons: ["max_daily_notional"] },
      { status: "denied", reasons: ["max_daily_notional"] },
      { status: "filled", cloid: "c3", oid: 3, filledSize: "0.01", avgPx: "85000" },
      { status: "rejected", cloid: "c4", reason: "Order has invalid price." },
      { status: "rejected", cloid: "c5", reason: "Order has invalid price." },
    ];

    for (const k of [1, 2, 3, 4, 5]) await h.advance(k);

    expect(h.view().deployment.status).toBe("running");
    expect(h.gateway.requests).toHaveLength(5);
  });

  it("暂停时那根还没下完（Bot 抛异常打断）：没发的部分不再发，分钟对账照常补挂离场单，恢复后从下一根接着跑", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(
      "if (n === 1) { strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); strategy.exit('stop', 'L', { stop: 80000 }); }",
    );
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "85000" },
    ];
    const submit = h.gateway.submit.bind(h.gateway);
    h.gateway.submit = (owner, request) =>
      request.action.kind === "position_tpsl"
        ? Promise.reject(new Error("bot unavailable"))
        : submit(owner, request);
    expect(await h.advance(1)).toHaveLength(1);
    h.gateway.submit = submit;

    await h.runner.pause(h.id);
    expect(h.snapshot().live?.pending).toBeNull();

    h.accounts.position = "0.01";
    h.gateway.requests.length = 0;
    h.gateway.outcomes = [{ status: "applied", orders: [{ oid: 10, cloid: null, role: "sl" }] }];
    h.at(afterClose(1) + 65_000);
    await h.runner.syncLive();
    expect(
      h.gateway.requests.map(({ request }) => [request.action.kind, request.key.source]),
    ).toEqual([["position_tpsl", "sync"]]);

    expect(await h.runner.resume(h.id, "mobile")).toMatchObject({ ok: true });
    await h.advance(2);
    expect(h.view().deployment).toMatchObject({
      status: "running",
      cursor: LAST_WARM_BAR + 2 * H4,
    });
  });
});

describe("实盘下单结果不明（SIGLA-2049）：立即暂停，每分钟按 cloid 查清", () => {
  it("收盘开仓结果不明：立即暂停并推送；查清前恢复不了；查到已成交就按 oid 记账（不当成手动成交），之后能恢复", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    h.gateway.outcomes = [{ status: "unknown", cloid: "0xcl1" }];
    await h.advance(1);

    expect(h.view().deployment).toMatchObject({ status: "paused", pauseReason: "unknown" });
    expect(h.notices.map((notice) => notice.kind)).toEqual(["paused_unknown"]);
    expect(await h.runner.resume(h.id, "mobile")).toEqual({ ok: false, error: "outcome_unknown" });

    const filledAt = afterClose(1) + 2_000;
    h.accounts.orderStatuses = { "0xcl1": { oid: 77, status: "filled" } };
    h.accounts.position = "0.01";
    h.accounts.accountFills = [
      {
        tid: 9,
        oid: 77,
        coin: "BTC",
        px: "85100",
        sz: "0.01",
        side: "buy",
        time: filledAt,
        fee: "0.38",
        builderFee: "0",
      },
    ];
    h.at(afterClose(1) + 65_000);
    await h.runner.syncLive();

    expect(h.snapshot().live?.unknownWrites).toBeUndefined();
    expect(h.snapshot().live?.ledger.position).toMatchObject({
      entryId: "L",
      size: "0.01",
      entryPrice: "85100",
    });
    expect(h.snapshot().live?.drift).toBeUndefined();
    expect(h.view().events.find((event) => event.kind === "unknown_resolved")).toMatchObject({
      cloid: "0xcl1",
      status: "filled",
    });
    expect(await h.runner.resume(h.id, "mobile")).toMatchObject({ ok: true });
  });

  it("HL 查不到这个 cloid：不到一分钟先等，过了一分钟算没到 HL，什么都不记", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    h.gateway.outcomes = [{ status: "unknown", cloid: "0xcl1" }];
    await h.advance(1);

    h.at(afterClose(1) + 30_000);
    await h.runner.syncLive();
    expect(h.snapshot().live?.unknownWrites).toHaveLength(1);

    h.at(afterClose(1) + 65_000);
    await h.runner.syncLive();
    expect(h.snapshot().live?.unknownWrites).toBeUndefined();
    expect(h.snapshot().live?.ledger.position).toBeNull();
    expect(h.view().events[0]).toMatchObject({ kind: "unknown_resolved", status: "missing" });
    expect(await h.runner.resume(h.id, "mobile")).toMatchObject({ ok: true });
  });

  it("分钟对账补挂离场单结果不明：运行中的部署立即暂停", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(
      "if (n === 1) { strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 }); strategy.exit('stop', 'L', { stop: 75000 }); }",
    );
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
    await h.advance(1);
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
        builderFee: "0",
      },
    ];
    h.gateway.outcomes = [{ status: "unknown", cloid: "0xcl2" }];
    h.at(filledAt + 5_000);

    await h.runner.syncLive();

    expect(h.view().deployment).toMatchObject({ status: "paused", pauseReason: "unknown" });
    expect(h.snapshot().live?.unknownWrites).toMatchObject([{ cloid: "0xcl2" }]);
  });

  it("换版本撤开仓单结果不明：换版本照常完成，运行中的部署随即按结果不明暂停", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 });",
    );
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
    await h.advance(1);
    h.gateway.outcomes = [{ status: "unknown", cloid: "0xcl3" }];
    h.at(afterClose(1) + 30_000);

    const switched = await h.runner.switchVersion(h.id, h.version("// v2"), "mobile");

    expect(switched).toMatchObject({
      ok: true,
      deployment: { status: "paused", pauseReason: "unknown" },
    });
    expect(h.snapshot().live?.unknownWrites).toHaveLength(1);
  });

  it("停止时平仓结果不明：不停止（close_failed），按结果不明暂停", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "85000" },
    ];
    await h.advance(1);
    h.gateway.outcomes = [{ status: "unknown", cloid: "0xcl4" }];

    expect(await h.runner.stop(h.id)).toEqual({ ok: false, error: "close_failed" });
    expect(h.view().deployment).toMatchObject({ status: "paused", pauseReason: "unknown" });
    expect(h.notices.map((notice) => notice.kind)).toContain("paused_unknown");
  });

  it("用户暂停时撤单结果不明：暂停原因记成结果不明并推送，查清前不能恢复", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 });",
    );
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
    await h.advance(1);
    h.gateway.outcomes = [{ status: "unknown", cloid: "0xcl5" }];

    expect(await h.runner.pause(h.id)).toMatchObject({
      ok: true,
      deployment: { status: "paused", pauseReason: "unknown" },
    });
    expect(h.notices.map((notice) => notice.kind)).toEqual(["paused_unknown"]);
    expect(await h.runner.resume(h.id, "mobile")).toEqual({ ok: false, error: "outcome_unknown" });
  });

  it("收盘开仓不明、暂停撤单又不明：两笔都记下、各自查清；暂停中查清后还挂着的开仓单撤掉", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 }); if (n === 2) strategy.entry('M', 'long', { qty: 0.01, qty_type: 'fixed', limit: 81000 });",
    );
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
    await h.advance(1);
    h.gateway.outcomes = [
      { status: "unknown", cloid: "0xcl6" },
      { status: "unknown", cloid: "0xcl7" },
    ];
    await h.advance(2);
    expect(h.view().deployment.pauseReason).toBe("unknown");
    expect(h.snapshot().live?.unknownWrites?.map((write) => write.cloid)).toEqual([
      "0xcl6",
      "0xcl7",
    ]);

    // 开仓单 M 其实挂上了；撤单那笔不是订单、查不了，直接算查清（L 其实也没撤掉，还挂着）
    h.accounts.orderStatuses = {
      "0xcl6": { oid: 9, status: "open" },
      c5: { oid: 5, status: "open" },
    };
    h.gateway.requests.length = 0;
    h.gateway.outcomes = [{ status: "applied" }];
    h.at(afterClose(2) + 65_000);
    await h.runner.syncLive();

    expect(h.snapshot().live?.unknownWrites).toBeUndefined();
    expect(h.gateway.requests.map(({ request }) => request.action)).toEqual([
      { kind: "cancel", coin: "BTC", oids: [5, 9] },
    ]);
    expect(h.snapshot().live?.ledger.orders).toEqual([]);
  });

  it("收盘比分钟对账先到、已有没查清的写：不求值、不发单，直接按结果不明暂停", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 }); if (n === 2) strategy.entry('M', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
    await h.advance(1);
    const snapshot = h.snapshot();
    const write = h.view().events.find((event) => event.kind === "live_write");
    if (write?.kind !== "live_write") throw new Error("no live write");
    h.deps.deployments.save(h.view().deployment, {
      snapshot: {
        ...snapshot,
        live: {
          ...snapshot.live!,
          unknownWrites: [
            {
              write: { request: write.request, intentId: write.intentId, reason: null },
              cloid: "0xcl8",
              time: afterClose(1) + 1_000,
            },
          ],
        },
      },
      events: [],
      equity: null,
    });
    h.gateway.requests.length = 0;
    h.gateway.outcomes = [{ status: "applied" }];

    await h.advance(2);

    expect(h.view().deployment).toMatchObject({ status: "paused", pauseReason: "unknown" });
    expect(h.gateway.requests.map(({ request }) => request.action.kind)).toEqual(["cancel"]);
  });
});

describe("连续被拒到上限的那一笔之后（SIGLA-2049）", () => {
  it("第 3 次被拒后这根不再往下发（后面挂离场单不会把计数清零），走完就暂停", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); if (n >= 2) strategy.close('L'); if (n === 4) strategy.exit('stop', 'L', { stop: 70000 });",
    );
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "85000" },
      { status: "rejected", cloid: "c2", reason: "Order has invalid price." },
      { status: "rejected", cloid: "c3", reason: "Order has invalid price." },
      { status: "rejected", cloid: "c4", reason: "Order has invalid price." },
      { status: "applied", orders: [{ oid: 20, cloid: null, role: "sl" }] },
    ];

    for (const k of [1, 2, 3, 4]) await h.advance(k);

    expect(h.view().deployment).toMatchObject({ status: "paused", pauseReason: "rejections" });
    expect(h.gateway.requests.map(({ request }) => request.action.kind)).toEqual([
      "order",
      "order",
      "order",
      "order",
    ]);
  });
});
