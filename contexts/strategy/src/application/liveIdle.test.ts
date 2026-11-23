import { describe, expect, it } from "vitest";

import type { LiveAccountFill } from "../domain/live/account";
import type { LiveDelegationState } from "../domain/live/delegation";
import { afterClose } from "./__fixtures__/deploymentHarness";
import { startLiveHarnessWithoutSafetyStop } from "./__fixtures__/liveDeploymentHarness";
import { nextDeploymentWake } from "./deployments";

type LiveHarness = Awaited<ReturnType<typeof startLiveHarnessWithoutSafetyStop>>;

/** 所有者手动的成交（本部署的单子解释不了）。 */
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

function setDelegation(h: LiveHarness, delegation: LiveDelegationState) {
  h.gateway.state = { ...h.gateway.state, delegation };
}

describe("空闲的实盘部署不做分钟对账（SIGLA-2269，spec §11.5）", () => {
  it("空仓、没有挂单：分钟对账不读仓位、不问 Bot 的委托；委托被撤销要到收盘才发现并暂停", async () => {
    const h = await startLiveHarnessWithoutSafetyStop("");
    setDelegation(h, { status: "inactive", validUntil: null });
    h.at(afterClose(1) - 3_600_000);

    expect(await h.runner.syncLive()).toEqual([]);

    expect(h.accounts.calls).toEqual([]);
    expect(h.view().deployment.status).toBe("running");

    await h.advance(1);

    expect(h.view().deployment).toMatchObject({
      status: "paused",
      pauseReason: "delegation_revoked",
    });
  });

  it("名下一个部署挂着单、另一个空闲：分钟对账只读挂着单的那个币的仓位", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 });",
    );
    const idleSnapshot = h.snapshot();
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
    await h.advance(1);
    const busy = h.view().deployment;
    h.deps.deployments.insert(
      { ...busy, id: crypto.randomUUID(), config: { ...busy.config, coin: "ETH" } },
      idleSnapshot,
    );
    h.accounts.calls.length = 0;

    expect(await h.runner.syncLive()).toEqual([]);

    expect(h.accounts.calls.map((call) => [call.method, call.arg])).toEqual([
      ["openPosition", "BTC"],
    ]);
  });

  it("alarm：全部空闲时只拨到下一根收盘；收盘挂上开仓单后，从下一分钟起恢复分钟对账；单子撤掉后又回到只等收盘", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 }); if (n === 2) strategy.cancel('L');",
    );

    expect(nextDeploymentWake(h.deps)).toBe(afterClose(1));

    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
    await h.advance(1);

    // 第 1 根收盘后 10 秒挂上 → 下一个整分钟后 5 秒
    expect(nextDeploymentWake(h.deps)).toBe(afterClose(1) + 55_000);

    h.gateway.outcomes = [{ status: "applied" }];
    await h.advance(2);

    expect(h.snapshot().live?.ledger.orders).toEqual([]);
    // 撤过单还要经一次分钟对账核对仓位（撤单回执不带撤之前成交了多少），核对过才回到只等收盘
    expect(nextDeploymentWake(h.deps)).toBe(afterClose(2) + 55_000);
    h.at(afterClose(2) + 55_000);
    await h.runner.syncLive();
    expect(nextDeploymentWake(h.deps)).toBe(afterClose(3));
  });

  it("暂停撤开仓单之前已部分成交（上一次分钟对账之后）：下一分钟对账补记成交、补挂止损，不等到下一根收盘", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(
      "if (n === 1) { strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 }); strategy.exit('stop', 'L', { stop: 75000 }); }",
    );
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
    await h.advance(1);
    h.accounts.position = "0.004";
    h.accounts.accountFills = [
      fill({ oid: 5, sz: "0.004", px: "80000", time: afterClose(1) + 80_000 }),
    ];
    h.at(afterClose(1) + 90_000);
    h.gateway.outcomes = [{ status: "applied" }];
    await h.runner.pause(h.id);
    expect(h.snapshot().live?.ledger).toMatchObject({ position: null, orders: [] });

    // 收盘后 100 秒暂停 → 下一个整分钟后 5 秒 = 收盘后 125 秒
    expect(nextDeploymentWake(h.deps)).toBe(afterClose(1) + 115_000);
    h.at(afterClose(1) + 115_000);
    h.gateway.requests.length = 0;
    h.gateway.outcomes = [{ status: "applied", orders: [{ oid: 10, cloid: null, role: "sl" }] }];
    await h.runner.syncLive();

    expect(h.snapshot().live?.ledger).toMatchObject({
      position: { entryId: "L", size: "0.004", entryPrice: "80000" },
      orders: [{ intentId: "stop", role: "sl", oid: 10 }],
    });
    expect(h.gateway.requests.map(({ request }) => request.action.kind)).toEqual(["position_tpsl"]);
  });
});

describe("空闲部署的收盘对账判仓位偏差（SIGLA-2269）：没有分钟对账，求值之前读一次该币仓位", () => {
  it("空闲期间所有者手动开了仓：下一根收盘发现，直接按偏差暂停（不等下一分钟确认），这根不跑脚本，之后恢复分钟对账", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(
      "if (n === 2) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    await h.advance(1);
    const manualAt = afterClose(1) + 600_000;
    h.accounts.position = "0.01";
    h.accounts.entryPrice = "86000";
    h.accounts.accountFills = [fill({ time: manualAt })];
    h.at(manualAt + 65_000);
    h.accounts.calls.length = 0;
    await h.runner.syncLive();
    expect(h.accounts.calls).toEqual([]);

    await h.advance(2);

    expect(h.view().deployment).toMatchObject({ status: "paused", pauseReason: "drift" });
    expect(h.gateway.requests).toEqual([]);
    expect(
      h.view().events.filter((event) => event.kind === "paused" || event.kind === "position_drift"),
    ).toMatchObject([
      { kind: "paused", reason: "drift" },
      { kind: "position_drift", expected: "0", actual: "0.01", actualEntryPrice: "86000" },
    ]);
    expect(h.notices.map((notice) => notice.kind)).toEqual(["paused_drift"]);
    // 报过偏差就不算空闲：照 SIGLA-2048 每分钟对账、每 5 分钟核对，对平了才清掉
    h.at(afterClose(2) + 65_000);
    h.accounts.calls.length = 0;
    await h.runner.syncLive();
    expect(h.accounts.calls.map((call) => call.method)).toEqual(["openPosition"]);
  });

  it("已经暂停的（用户暂停）：只记下偏差，不改暂停原因、不另推送", async () => {
    const h = await startLiveHarnessWithoutSafetyStop("");
    await h.runner.pause(h.id);
    h.notices.length = 0;
    h.accounts.position = "-0.01";
    h.accounts.accountFills = [fill({ side: "sell", time: afterClose(1) - 600_000 })];

    await h.advance(1);

    expect(h.view().deployment).toMatchObject({ status: "paused", pauseReason: "user" });
    expect(h.snapshot().live?.drift).toMatchObject({ actual: "-0.01", reported: true });
    expect(h.view().events.filter((event) => event.kind === "position_drift")).toMatchObject([
      { expected: "0", actual: "-0.01" },
    ]);
    expect(h.notices).toEqual([]);
  });

  it("两根之间手动开了又平：不算偏差，攒下的手动成交清掉，这根照常求值下单", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(
      "if (n === 2) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    await h.advance(1);
    const manualAt = afterClose(1) + 600_000;
    h.accounts.accountFills = [
      fill({ time: manualAt }),
      fill({ tid: 101, side: "sell", time: manualAt + 60_000 }),
    ];
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "85000" },
    ];

    await h.advance(2);

    expect(h.view().deployment.status).toBe("running");
    expect(h.view().events.map((event) => event.kind)).not.toContain("position_drift");
    expect(h.snapshot().live?.manualFills ?? []).toEqual([]);
    expect(h.gateway.requests.map(({ request }) => request.action.kind)).toEqual(["order"]);
  });
});
