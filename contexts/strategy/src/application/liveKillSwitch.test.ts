import { describe, expect, it } from "vitest";

import { afterClose } from "./__fixtures__/deploymentHarness";
import { startLiveHarness } from "./__fixtures__/liveDeploymentHarness";

// kill switch（SIGLA-2051，spec §11.6、§12 第 5 条）：所有者在 Bot 里拉下「Stop bot trading」，全部实盘部署立即暂停——撤掉未成交的
// 开仓单（Bot 放行策略来源的撤单与只减仓），持仓和交易所上的离场单不动，推送说明；拉着的时候不能恢复，解除后也不自动恢复，要在手机上
// 恢复。Bot 拉闸那一刻直接通知 strategy；通知没到，分钟对账 / 收盘推进问 `readiness` 时也会看到。

type LiveHarness = Awaited<ReturnType<typeof startLiveHarness>>;

function setKillSwitch(h: LiveHarness, engaged: boolean) {
  h.gateway.state = {
    ...h.gateway.state,
    policy: { ...h.gateway.state.policy, killSwitch: engaged },
  };
}

/** 第 1 根收盘挂上一张限价开仓单（oid 5）。 */
async function withRestingEntry() {
  const h = await startLiveHarness(
    "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 });",
  );
  h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
  await h.advance(1);
  h.gateway.requests.length = 0;
  return h;
}

describe("kill switch：全部实盘部署暂停（SIGLA-2051）", () => {
  it("Bot 拉闸时通知：立即暂停（kill_switch），撤掉开仓单，推送", async () => {
    const h = await withRestingEntry();
    setKillSwitch(h, true);
    h.at(afterClose(1) + 10_000);

    expect(await h.runner.pauseLiveForKillSwitch()).toEqual({ paused: 1 });

    expect(h.view().deployment).toMatchObject({ status: "paused", pauseReason: "kill_switch" });
    expect(h.gateway.requests.map(({ request }) => request.action)).toEqual([
      { kind: "cancel", coin: "BTC", oids: [5] },
    ]);
    expect(h.notices.map((notice) => notice.kind)).toEqual(["paused_kill_switch"]);
  });

  it("通知没到：分钟对账从 readiness 看到 kill switch 也暂停", async () => {
    const h = await withRestingEntry();
    const syncAt = afterClose(1) + 65_000;
    setKillSwitch(h, true);
    h.at(syncAt);

    await h.runner.syncLive();

    expect(h.view().deployment).toMatchObject({ status: "paused", pauseReason: "kill_switch" });
    expect(h.notices.map((notice) => notice.kind)).toEqual(["paused_kill_switch"]);
  });

  it("收盘比分钟对账先到：不求值、不发新单，按 kill switch 暂停", async () => {
    const h = await startLiveHarness(
      "if (n === 2) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    await h.advance(1);
    setKillSwitch(h, true);

    await h.advance(2);

    expect(h.view().deployment).toMatchObject({ status: "paused", pauseReason: "kill_switch" });
    expect(h.gateway.requests).toEqual([]);
  });

  it("已经暂停的部署不重复暂停、不改原因；没有实盘部署时什么都不做", async () => {
    const h = await withRestingEntry();
    await h.runner.pause(h.id);
    h.notices.length = 0;
    setKillSwitch(h, true);

    expect(await h.runner.pauseLiveForKillSwitch()).toEqual({ paused: 0 });
    expect(h.view().deployment).toMatchObject({ status: "paused", pauseReason: "user" });
    expect(h.notices).toEqual([]);
  });

  it("kill switch 还拉着时不能恢复；解除后不自动恢复，在手机上恢复", async () => {
    const h = await withRestingEntry();
    setKillSwitch(h, true);
    await h.runner.pauseLiveForKillSwitch();

    expect(await h.runner.resume(h.id, "mobile")).toEqual({ ok: false, error: "kill_switch" });

    setKillSwitch(h, false);
    await h.runner.syncLive();
    expect(h.view().deployment.status).toBe("paused");
    expect(await h.runner.resume(h.id, "mobile")).toMatchObject({
      ok: true,
      deployment: { status: "running" },
    });
  });
});
