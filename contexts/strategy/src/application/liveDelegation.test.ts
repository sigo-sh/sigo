import { describe, expect, it } from "vitest";

import type { LiveDelegationState } from "../domain/live/delegation";
import { afterClose } from "./__fixtures__/deploymentHarness";
import { startLiveHarness } from "./__fixtures__/liveDeploymentHarness";

const HOUR = 3_600_000;

type LiveHarness = Awaited<ReturnType<typeof startLiveHarness>>;

function setDelegation(h: LiveHarness, delegation: LiveDelegationState) {
  h.gateway.state = { ...h.gateway.state, delegation };
}

/** 第 1 根收盘挂上一张限价开仓单（oid 5）。 */
async function withRestingEntry(source = "") {
  const h = await startLiveHarness(
    `if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 }); ${source}`,
  );
  h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
  await h.advance(1);
  h.gateway.requests.length = 0;
  return h;
}

describe("委托快到期或被撤销（SIGLA-2050）：分钟对账查 Bot 的委托状态", () => {
  it("离到期不到 24 小时还没续期：暂停（delegation_expiring），趁 key 还能用撤掉开仓单，推送不能静音", async () => {
    const h = await withRestingEntry();
    await h.runner.mute(h.id, true);
    const syncAt = afterClose(1) + 65_000;
    setDelegation(h, { status: "active", validUntil: syncAt + 2 * HOUR });
    h.at(syncAt);

    await h.runner.syncLive();

    expect(h.view().deployment).toMatchObject({
      status: "paused",
      pauseReason: "delegation_expiring",
    });
    expect(h.gateway.requests.map(({ request }) => request.action)).toEqual([
      { kind: "cancel", coin: "BTC", oids: [5] },
    ]);
    expect(h.notices.map((notice) => notice.kind)).toEqual(["paused_delegation_expiring"]);
  });

  it("被撤销：立即暂停（delegation_revoked），不发任何写，推送提醒手动撤开仓单；失效期间照常记账但不补挂离场单", async () => {
    const h = await withRestingEntry("strategy.exit('stop', 'L', { stop: 75000 });");
    const filledAt = afterClose(1) + 30_000;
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
    setDelegation(h, { status: "inactive", validUntil: null });
    h.at(filledAt + 35_000);

    await h.runner.syncLive();
    h.at(filledAt + 95_000);
    await h.runner.syncLive();

    expect(h.view().deployment).toMatchObject({
      status: "paused",
      pauseReason: "delegation_revoked",
    });
    expect(h.gateway.requests).toEqual([]);
    expect(h.snapshot().live?.ledger.position).toMatchObject({ entryId: "L", size: "0.01" });
    expect(h.notices.map((notice) => notice.kind)).toEqual([
      "live_opened",
      "paused_delegation_revoked",
    ]);
  });

  it("问 Bot 时顺带报运行中 + 暂停中的实盘部署数（SIGLA-2152：Bot 的续期提醒据此注明）", async () => {
    const h = await withRestingEntry();
    h.gateway.reports.length = 0;
    h.at(afterClose(1) + 65_000);

    await h.runner.syncLive();
    await h.runner.pause(h.id);
    await h.advance(2);

    expect(h.gateway.reports).toEqual([{ liveDeployments: 1 }, { liveDeployments: 1 }]);
  });

  it("轮换 key 中照常运行，不暂停", async () => {
    const h = await withRestingEntry();
    const syncAt = afterClose(1) + 65_000;
    setDelegation(h, { status: "rotating", validUntil: syncAt + 48 * HOUR });
    h.at(syncAt);

    await h.runner.syncLive();

    expect(h.view().deployment.status).toBe("running");
  });

  it("委托快到期或失效时恢复被拒；续期后在手机上恢复", async () => {
    const h = await withRestingEntry();
    const syncAt = afterClose(1) + 65_000;
    setDelegation(h, { status: "active", validUntil: syncAt + 2 * HOUR });
    h.at(syncAt);
    await h.runner.syncLive();

    expect(await h.runner.resume(h.id, "mobile")).toEqual({
      ok: false,
      error: "delegation_expiring",
    });
    setDelegation(h, { status: "inactive", validUntil: null });
    expect(await h.runner.resume(h.id, "mobile")).toEqual({
      ok: false,
      error: "delegation_inactive",
    });
    setDelegation(h, { status: "active", validUntil: syncAt + 90 * 24 * HOUR });
    expect(await h.runner.resume(h.id, "mobile")).toMatchObject({
      ok: true,
      deployment: { status: "running" },
    });
  });

  it("收盘比分钟对账先到时委托已失效：不求值、不发单，按委托失效暂停并推送", async () => {
    const h = await startLiveHarness(
      "if (n === 2) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    await h.advance(1);
    setDelegation(h, { status: "inactive", validUntil: null });

    await h.advance(2);

    expect(h.view().deployment).toMatchObject({
      status: "paused",
      pauseReason: "delegation_revoked",
    });
    expect(h.gateway.requests).toEqual([]);
    expect(h.notices.map((notice) => notice.kind)).toEqual(["paused_delegation_revoked"]);
  });

  it("委托失效时被强平：照样停止，一笔都不发（剩下的仓位交给所有者）", async () => {
    const h = await startLiveHarness(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "85000" },
    ];
    await h.advance(1);
    h.gateway.requests.length = 0;
    setDelegation(h, { status: "inactive", validUntil: null });
    const liquidatedAt = afterClose(1) + 60_000;
    h.accounts.position = "0.006";
    h.accounts.accountFills = [
      {
        tid: 1,
        oid: 900,
        coin: "BTC",
        px: "80500",
        sz: "0.004",
        side: "sell",
        time: liquidatedAt,
        fee: "0",
        builderFee: "0",
        liquidatedUser: `0x${"a".repeat(40)}`,
      },
    ];
    h.at(liquidatedAt + 5_000);

    await h.runner.syncLive();

    expect(h.view().deployment).toMatchObject({ status: "stopped", stopReason: "liquidated" });
    expect(h.gateway.requests).toEqual([]);
  });

  it("委托失效后所有者按推送手动撤掉开仓单：分钟对账从账本去掉它，保留持仓停止不发写；平仓停止平不了", async () => {
    const h = await withRestingEntry();
    setDelegation(h, { status: "inactive", validUntil: null });
    h.at(afterClose(1) + 65_000);
    await h.runner.syncLive();
    expect(h.snapshot().live?.ledger.orders).toMatchObject([{ oid: 5, role: "entry" }]);

    h.accounts.orderStatuses = { c5: { oid: 5, status: "canceled" } };
    h.at(afterClose(1) + 125_000);
    await h.runner.syncLive();

    expect(h.snapshot().live?.ledger.orders).toEqual([]);
    expect(await h.runner.stop(h.id, "keep")).toMatchObject({
      ok: true,
      deployment: { status: "stopped", stopReason: "user" },
    });
    expect(h.gateway.requests).toEqual([]);
  });

  it("委托失效时选平仓停止：发不了单，返回 close_failed，部署不停", async () => {
    const h = await startLiveHarness(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "85000" },
    ];
    await h.advance(1);
    h.gateway.requests.length = 0;
    setDelegation(h, { status: "inactive", validUntil: null });

    expect(await h.runner.stop(h.id)).toEqual({ ok: false, error: "close_failed" });
    expect(h.gateway.requests).toEqual([]);
  });

  it("问不到 Bot 的委托状态：这一分钟不判委托，照常对账，错误记进失败", async () => {
    const h = await withRestingEntry();
    h.gateway.readiness = () => Promise.reject(new Error("bot unavailable"));
    h.accounts.calls.length = 0;
    h.at(afterClose(1) + 65_000);

    expect(await h.runner.syncLive()).toMatchObject([{ deploymentId: h.id }]);
    expect(h.view().deployment.status).toBe("running");
    expect(h.accounts.calls.map((call) => call.method)).toContain("openPosition");
  });
});
