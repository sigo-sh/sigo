import { describe, expect, it } from "vitest";

import { afterClose, H4, LAST_WARM_BAR } from "./__fixtures__/deploymentHarness";
import {
  COUNT_PREFIX,
  startLiveHarnessWithoutSafetyStop,
} from "./__fixtures__/liveDeploymentHarness";

type LiveHarness = Awaited<ReturnType<typeof startLiveHarnessWithoutSafetyStop>>;

/** 第 1 根交易根挂一张限价开仓单（挂着不成交，不产生离场单）。 */
const ENTRY_ON_FIRST_BAR =
  "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 });";

/** 第 1 根交易根的收盘时刻。 */
const FIRST_CLOSE = LAST_WARM_BAR + 2 * H4;

/**
 * 同一所有者再添几个一模一样的实盘部署（一个币只能有一个实盘部署是启动预检的事，排队不看币）：复制刚启动的那个。返回按推进
 * 顺序（`listActive`：下一次推进时刻，再按 id）排好的全部部署 id。
 */
function withSiblings(h: LiveHarness, extra: number): string[] {
  const deployment = h.deps.deployments.get(h.id)!;
  const snapshot = h.deps.deployments.snapshot(h.id)!;
  for (let i = 0; i < extra; i += 1)
    h.deps.deployments.insert({ ...deployment, id: crypto.randomUUID() }, snapshot);
  return h.deps.deployments.listActive().map((item) => item.id);
}

/** 这几个部署发出的写（按提交先后）。 */
function submittedBy(h: LiveHarness): string[] {
  return h.gateway.requests.map(({ request }) => request.deploymentId);
}

describe("收盘开仓按所有者排队（SIGLA-2342）：SQLite + fake Bot + fake HL 账户", () => {
  it("同一收盘 3 个部署各开一张、Bot 每分钟额度 2：前两个照发，第三个顺延（记事件、推送、不算被拒），额度腾出来再发", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(ENTRY_ON_FIRST_BAR);
    const [first, second, third] = withSiblings(h, 2);
    h.gateway.state.policy.perMinuteActionLimit = 2;
    h.gateway.outcome = { status: "resting", cloid: "c", oid: 5 };

    await h.advance(1);

    expect(submittedBy(h)).toEqual([first, second]);
    const deferred = h.deps.deployments.get(third!)!;
    // 最早那笔滑出 60 秒窗口（多等 1 秒）
    expect(deferred.nextRunAt).toBe(afterClose(1) + 61_000);
    expect(h.deps.deployments.eventsOfKind(third!, "live_deferred")).toEqual([
      { kind: "live_deferred", time: FIRST_CLOSE, intentId: "L", until: afterClose(1) + 61_000 },
    ]);
    expect(h.notices.filter((notice) => notice.deploymentId === third)).toEqual([
      expect.objectContaining({ kind: "live_deferred", time: FIRST_CLOSE }),
    ]);
    expect(h.notices.map((notice) => notice.kind)).not.toContain("rejected_signal");
    expect(h.deps.deployments.snapshot(third!)!.live!.rejections ?? 0).toBe(0);

    h.at(afterClose(1) + 61_000);
    await h.runner.advance();

    expect(submittedBy(h)).toEqual([first, second, third]);
    // 这根走完：游标前进到第 1 根，下一次推进回到下一根收盘（不是 30 秒一重试）
    const done = h.deps.deployments.get(third!)!;
    expect(done.cursor).toBe(FIRST_CLOSE - H4);
    expect(done.nextRunAt).toBe(h.deps.deployments.get(first!)!.nextRunAt);
    expect(h.deps.deployments.snapshot(third!)!.live!.pending).toBeNull();
  });

  it("先到先发：先开始等的先发，晚到的排在后面（哪怕推进顺序上它靠前）", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(ENTRY_ON_FIRST_BAR);
    const deployment = h.deps.deployments.get(h.id)!;
    const snapshot = h.deps.deployments.snapshot(h.id)!;
    // id 决定同一时刻到点的推进顺序：B 排最后、X 排最前
    const b = "ffffffff-ffff-4fff-bfff-ffffffffffff";
    const x = "00000000-0000-4000-8000-000000000000";
    h.deps.deployments.insert({ ...deployment, id: b }, snapshot);
    // X 晚到（比如归档晚收录、30 秒后重试）
    h.deps.deployments.insert(
      { ...deployment, id: x, nextRunAt: afterClose(1) + 30_000 },
      snapshot,
    );
    h.gateway.state.policy.perMinuteActionLimit = 1;
    h.gateway.outcome = { status: "resting", cloid: "c", oid: 5 };

    await h.advance(1);
    h.at(afterClose(1) + 30_000);
    await h.runner.advance();
    expect(submittedBy(h)).toEqual([h.id]);

    // B、X 同时到点：B 先开始等，先发；X 再等一轮
    h.at(afterClose(1) + 61_000);
    await h.runner.advance();
    expect(submittedBy(h)).toEqual([h.id, b]);
    expect(h.deps.deployments.get(x)!.nextRunAt).toBe(afterClose(1) + 122_000);
    // X 只在开始等时记一次顺延
    expect(h.deps.deployments.eventsOfKind(x, "live_deferred")).toHaveLength(1);

    h.at(afterClose(1) + 122_000);
    await h.runner.advance();
    expect(submittedBy(h)).toEqual([h.id, b, x]);
  });

  it("Bot 只因每分钟额度拒（占额度的是 Bot 自己的写）：顺延，不算被拒，满一个窗口后用同一个键重发", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(ENTRY_ON_FIRST_BAR);
    h.gateway.outcomes = [
      { status: "denied", reasons: ["minute_action_limit"] },
      { status: "resting", cloid: "c", oid: 5 },
    ];

    await h.advance(1);

    expect(h.deps.deployments.get(h.id)!.nextRunAt).toBe(afterClose(1) + 61_000);
    expect(h.deps.deployments.eventsOfKind(h.id, "live_deferred")).toEqual([
      { kind: "live_deferred", time: FIRST_CLOSE, intentId: "L", until: afterClose(1) + 61_000 },
    ]);
    expect(h.notices.map((notice) => notice.kind)).toEqual(["live_deferred"]);
    expect(h.deps.deployments.snapshot(h.id)!.live!.rejections ?? 0).toBe(0);

    h.at(afterClose(1) + 61_000);
    await h.runner.advance();

    const [first, retried] = h.gateway.requests.map(({ request }) => request);
    expect(retried).toEqual(first);
    expect(h.view().deployment.status).toBe("running");
    expect(h.deps.deployments.snapshot(h.id)!.live!.pending).toBeNull();
  });

  it("静音的部署：顺延照记事件，不推送", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(ENTRY_ON_FIRST_BAR);
    await h.runner.mute(h.id, true);
    h.gateway.outcomes = [{ status: "denied", reasons: ["minute_action_limit"] }];

    await h.advance(1);

    expect(h.deps.deployments.eventsOfKind(h.id, "live_deferred")).toHaveLength(1);
    expect(h.notices).toEqual([]);
  });

  it("Bot 回额度满之后到的部署也排队：本地按占满一个窗口算，先被拒的先发", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(ENTRY_ON_FIRST_BAR);
    const deployment = h.deps.deployments.get(h.id)!;
    const snapshot = h.deps.deployments.snapshot(h.id)!;
    // 晚 30 秒到、推进顺序上排在最前
    const late = "00000000-0000-4000-8000-000000000000";
    h.deps.deployments.insert(
      { ...deployment, id: late, nextRunAt: afterClose(1) + 30_000 },
      snapshot,
    );
    h.gateway.outcomes = [{ status: "denied", reasons: ["minute_action_limit"] }];
    h.gateway.outcome = { status: "resting", cloid: "c", oid: 5 };

    await h.advance(1);
    h.at(afterClose(1) + 30_000);
    await h.runner.advance();

    // 本地记账没满，但 Bot 刚说满了：晚到的不发，同样等到 61 秒
    expect(submittedBy(h)).toEqual([h.id]);
    expect(h.deps.deployments.get(late)!.nextRunAt).toBe(afterClose(1) + 61_000);

    h.at(afterClose(1) + 61_000);
    await h.runner.advance();
    expect(submittedBy(h)).toEqual([h.id, h.id, late]);
  });

  it("排队期间之前挂着的限价开仓成交了：分钟对账照常补挂离场单，到点那笔开仓按已有仓位放弃", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(
      "if (n === 1) { strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed', limit: 80000 }); strategy.exit('bracket', 'L', { stop: 75000 }); } if (n === 2) strategy.entry('M', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    h.gateway.state.policy.perMinuteActionLimit = 1;
    h.gateway.outcomes = [{ status: "resting", oid: 5, cloid: "c5" }];
    await h.advance(1);
    h.deps.deployments.saveLiveOpenSpends([{ at: afterClose(2) - 5_000, actions: 1 }]);
    await h.advance(2);
    expect(h.deps.deployments.eventsOfKind(h.id, "live_deferred")).toHaveLength(1);
    h.gateway.requests.length = 0;

    // 排队的这一分钟里，第 1 根挂的限价开仓成交了
    const filledAt = afterClose(2) + 20_000;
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
    h.gateway.outcome = { status: "applied", orders: [{ oid: 20, cloid: null, role: "sl" }] };
    h.at(filledAt + 10_000);
    await h.runner.syncLive();

    expect(h.gateway.requests.map(({ request }) => request.action)).toEqual([
      { kind: "position_tpsl", coin: "BTC", tpTriggerPx: null, slTriggerPx: "75000" },
    ]);

    // 到点：已经有仓位，排队的那笔开仓放弃；离场单已齐，不重挂
    h.gateway.requests.length = 0;
    h.at(afterClose(2) + 56_000);
    await h.runner.advance();
    expect(h.gateway.requests).toEqual([]);
    expect(h.deps.deployments.eventsOfKind(h.id, "live_skipped")).toEqual([
      expect.objectContaining({ intentId: "M", reason: "entry_aborted" }),
    ]);
    expect(h.deps.deployments.snapshot(h.id)!.live!.pending).toBeNull();
  });

  it("排队拖过了下一根收盘：那笔开仓不再发（记放弃），不当成结果不明暂停，下一根照常推进", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(ENTRY_ON_FIRST_BAR);
    h.gateway.outcomes = [{ status: "denied", reasons: ["minute_action_limit"] }];
    await h.advance(1);
    expect(h.deps.deployments.eventsOfKind(h.id, "live_deferred")).toHaveLength(1);

    await h.advance(2);

    expect(h.gateway.requests).toHaveLength(1);
    expect(h.view().deployment.status).toBe("running");
    expect(h.deps.deployments.snapshot(h.id)!.live!.unknownWrites ?? []).toEqual([]);
    expect(h.notices.map((notice) => notice.kind)).not.toContain("paused_unknown");
    expect(h.deps.deployments.eventsOfKind(h.id, "live_skipped")).toEqual([
      { kind: "live_skipped", time: FIRST_CLOSE, intentId: "L", reason: "entry_aborted" },
    ]);
    // 第 2 根照常求值、走完
    expect(h.deps.deployments.get(h.id)!.cursor).toBe(FIRST_CLOSE);
  });

  it("排队时换了版本：旧版本排队的开仓不再发（记放弃），这根照常收尾", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(ENTRY_ON_FIRST_BAR);
    h.gateway.state.policy.perMinuteActionLimit = 1;
    h.deps.deployments.saveLiveOpenSpends([{ at: afterClose(1) - 5_000, actions: 1 }]);
    await h.advance(1);
    expect(h.deps.deployments.eventsOfKind(h.id, "live_deferred")).toHaveLength(1);

    h.at(afterClose(1) + 20_000);
    const next = h.version(`${COUNT_PREFIX}\n`);
    expect(await h.runner.switchVersion(h.id, next, "mobile")).toMatchObject({ ok: true });

    h.at(afterClose(1) + 56_000);
    await h.runner.advance();
    expect(h.gateway.requests).toEqual([]);
    expect(h.deps.deployments.eventsOfKind(h.id, "live_skipped")).toEqual([
      { kind: "live_skipped", time: FIRST_CLOSE, intentId: "L", reason: "entry_aborted" },
    ]);
    expect(h.deps.deployments.snapshot(h.id)!.live!.pending).toBeNull();
    expect(h.deps.deployments.get(h.id)!.cursor).toBe(FIRST_CLOSE - H4);
  });

  it("额度用满时只减仓的写照发：平多照发，反手开空顺延", async () => {
    const h = await startLiveHarnessWithoutSafetyStop(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); if (n === 2) { strategy.close('L'); strategy.entry('S', 'short', { qty: 0.01, qty_type: 'fixed' }); }",
    );
    h.gateway.state.policy.perMinuteActionLimit = 1;
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "85000" },
      { status: "filled", cloid: "c2", oid: 2, filledSize: "0.01", avgPx: "86000" },
    ];
    await h.advance(1);
    h.accounts.position = "0.01";
    // 同一所有者别的部署刚在这一分钟开过仓
    h.deps.deployments.saveLiveOpenSpends([{ at: afterClose(2) - 5_000, actions: 1 }]);
    h.gateway.requests.length = 0;

    await h.advance(2);

    expect(h.gateway.requests.map(({ request }) => request.action)).toEqual([
      expect.objectContaining({ kind: "order", side: "sell", reduceOnly: true }),
    ]);
    expect(h.deps.deployments.eventsOfKind(h.id, "live_deferred")).toEqual([
      expect.objectContaining({ intentId: "S", until: afterClose(2) - 5_000 + 61_000 }),
    ]);
  });
});
