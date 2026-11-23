import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it, vi } from "vitest";

import { createSqliteDeploymentRepository, LiveAccountReadBusyError } from "@sigla/strategy/server";
import { FakeLiveAccountReader, FakeLiveTradingGateway } from "@sigla/strategy/testing";

import {
  afterClose,
  call,
  H4,
  LAST_WARM_BAR,
  publishCoverage,
  START,
  WARM_BARS,
} from "../tests/testing/deploymentWorld";
import { startLive } from "../tests/testing/liveWorld";

it("真实 StrategyOwner 的默认开关关闭：实盘不创建、不占配额", async () => {
  const token = "a".repeat(43);
  const result = await call<{ error: string; reasons: { code: string }[] }>(
    "POST",
    "/deployments",
    token,
    {
      mode: "live",
      versionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      runConfigId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    },
  );
  expect(result.status).toBe(422);
  expect(result.json).toMatchObject({
    error: "live_disabled",
    reasons: [{ code: "live_disabled" }],
  });
  expect(
    (await env.STRATEGY_OWNER.getByName("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa").quota()).deployments
      .active,
  ).toBe(0);
});

describe("HL 账户请求与采集、盘中共用节流账", () => {
  it("普通账户读取给停止留出 42 权重，总量仍受限，耗尽时给出窗口释放时间", async () => {
    const collector = env.ARCHIVE_COLLECTOR.getByName("account-budget-test");
    // 集成环境是 collector，总预算 600 / 分钟；账户和行情同算。
    expect(await collector.reserveLiveAccountRead(558, false)).toMatchObject({ ok: true });
    expect(await collector.reserveLiveAccountRead(1, false)).toMatchObject({ ok: false });
    expect(await collector.reserveLiveAccountRead(42, true)).toMatchObject({ ok: true });
    const denied = await collector.reserveLiveAccountRead(2, true);
    if (denied.ok) throw new Error("expected the account budget to be exhausted");
    expect(denied.retryAt).toBeGreaterThan(Date.now());
    expect(await collector.reserveAccountRead(1)).toBe(false);
  });

  it("旧 RPC 仍返回 boolean，成交附加权重即使超限也留在共用账上", async () => {
    const collector = env.ARCHIVE_COLLECTOR.getByName("account-extra-budget-test");
    expect(await collector.reserveAccountRead(558)).toBe(true);
    const stop = await collector.reserveLiveAccountRead(42, true);
    if (!stop.ok) throw new Error("expected a stop reservation");
    await collector.recordLiveAccountReadExtra(1);
    await collector.settleLiveAccountRead(stop.id, 41);
    expect(await collector.reserveAccountRead(1)).toBe(false);
  });
});

/** fakeServer 里的用户与手机会话。 */
const ALICE = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", mobile: "a".repeat(43) };
/** 另一个用户：手机与 web 两个会话。 */
const CAROL = {
  id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  mobile: "c".repeat(43),
  web: "e".repeat(43),
};

/** 第三个用户：只有手机会话。 */
const FRANK = { id: "ffffffff-ffff-4fff-8fff-ffffffffffff", mobile: "f".repeat(43) };

it("真实 alarm + 沙箱：实盘只求信号，fake Bot 确认成交后同根挂离场单并持久化", async () => {
  const gateway = new FakeLiveTradingGateway();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  try {
    const started = await startLive(
      ALICE,
      `state.n = (typeof state.n === 'number' ? state.n : 0) + 1; if (state.n > ${WARM_BARS} && strategy.position_size === 0) { strategy.entry('L', 'long', { qty: 0.001, qty_type: 'fixed' }); strategy.exit('stop', 'L', { stop: 80000 }); }`,
      gateway,
    );
    const { owner } = started;
    // 刚启动空仓、没有挂单（空闲）：不做分钟对账，alarm 只拨到下一根收盘（SIGLA-2269）
    expect(started.alarm).toBe(afterClose(1));
    gateway.outcomes = [
      { status: "filled", oid: 1, cloid: "filled", filledSize: "0.001", avgPx: "85000" },
      { status: "applied", orders: [{ oid: 10, cloid: null, role: "sl" }] },
    ];
    vi.setSystemTime(afterClose(3));
    await publishCoverage(afterClose(3));
    expect(await runDurableObjectAlarm(owner)).toBe(true);
    expect(gateway.requests.map(({ request }) => request.action.kind)).toEqual([
      "order",
      "position_tpsl",
    ]);
    expect(gateway.requests.map(({ request }) => request.key)).toEqual(
      [0, 1].map((seq) => ({ barOpenTime: LAST_WARM_BAR + 3 * H4, seq })),
    );
    await runInDurableObject(owner, async (_, state) => {
      const snapshot = createSqliteDeploymentRepository(state.storage).snapshot(
        started.deployment.id,
      )!;
      expect(snapshot.live?.ledger.position).toMatchObject({ size: "0.001", entryPrice: "85000" });
      expect(snapshot.live?.ledger.orders).toEqual([
        { oid: 10, cloid: null, role: "sl", intentId: "stop" },
      ]);
      expect(JSON.parse(snapshot.signal.state).n).toBe(WARM_BARS + 3);
      // 下一根收盘照常排上；alarm 先拨到下一分钟的实盘对账（SIGLA-2045）
      expect(
        createSqliteDeploymentRepository(state.storage).get(started.deployment.id)?.nextRunAt,
      ).toBe(afterClose(4));
      const alarm = await state.storage.getAlarm();
      expect(alarm! % 60_000).toBe(5_000);
      expect(alarm!).toBeLessThanOrEqual(afterClose(4));
    });
  } finally {
    vi.useRealTimers();
  }
});

it("HTTP 生命周期（SIGLA-2047）：暂停任何端都行，恢复与换版本只认手机；平仓没平掉 409，保留持仓停止", async () => {
  const gateway = new FakeLiveTradingGateway();
  const accounts = new FakeLiveAccountReader();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  try {
    const { owner, deployment, versionId } = await startLive(
      CAROL,
      `state.n = (typeof state.n === 'number' ? state.n : 0) + 1; if (state.n === ${WARM_BARS} + 1) { strategy.entry('L', 'long', { qty: 0.001, qty_type: 'fixed' }); strategy.exit('stop', 'L', { stop: 80000 }); }`,
      gateway,
      accounts,
    );
    // 交易所上的仓位和开仓回执一致（不然分钟对账会判仓位偏差）；收盘下单之前还是空仓（空闲部署收盘时先读一次仓位判偏差，
    // SIGLA-2269）
    accounts.position = "0.001";
    vi.spyOn(accounts, "openPosition").mockResolvedValueOnce({ size: "0", entryPrice: null });
    const path = `/deployments/${deployment.id}`;
    gateway.outcomes = [
      { status: "filled", oid: 1, cloid: "filled", filledSize: "0.001", avgPx: "85000" },
      { status: "applied", orders: [{ oid: 10, cloid: null, role: "sl" }] },
    ];
    vi.setSystemTime(afterClose(1));
    await publishCoverage(afterClose(1));
    await runDurableObjectAlarm(owner);
    gateway.requests.length = 0;

    expect(await call("POST", `${path}/pause`, CAROL.web)).toMatchObject({
      status: 200,
      json: { deployment: { status: "paused", pauseReason: "user" } },
    });
    expect(await call("POST", `${path}/resume`, CAROL.web)).toEqual({
      status: 403,
      json: {
        error: "PHONE_ONLY",
        detail: "resume or switch the version of a live deployment on your phone",
      },
    });
    expect(await call("POST", `${path}/version`, CAROL.web, { versionId })).toMatchObject({
      status: 403,
      json: { error: "PHONE_ONLY" },
    });
    expect(await call("POST", `${path}/resume`, CAROL.mobile)).toMatchObject({
      status: 200,
      json: { deployment: { status: "running" } },
    });

    // 平仓被风控闸拒：不停止，离场单还在交易所上
    gateway.outcomes = [{ status: "denied", reasons: ["kill_switch"] }];
    expect(await call("POST", `${path}/stop`, CAROL.web)).toMatchObject({
      status: 409,
      json: { error: "CLOSE_FAILED" },
    });
    expect(gateway.requests.map(({ request }) => request.action)).toEqual([
      expect.objectContaining({ kind: "order", side: "sell", size: "0.001", reduceOnly: true }),
    ]);
    expect(await call("POST", `${path}/stop`, CAROL.web, { position: "hold" })).toMatchObject({
      status: 400,
    });

    gateway.requests.length = 0;
    expect(await call("POST", `${path}/stop`, CAROL.web, { position: "keep" })).toMatchObject({
      status: 200,
      json: { deployment: { status: "stopped", stopReason: "user" } },
    });
    expect(gateway.requests).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

it("HTTP 仓位偏差（SIGLA-2048）：读额度耗尽时停止和恢复回 503，额度恢复后可选择按实际仓位继续", async () => {
  const gateway = new FakeLiveTradingGateway();
  const accounts = new FakeLiveAccountReader();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  try {
    const { owner, deployment } = await startLive(
      FRANK,
      `state.n = (typeof state.n === 'number' ? state.n : 0) + 1; if (state.n === ${WARM_BARS} + 1) strategy.entry('L', 'long', { qty: 0.001, qty_type: 'fixed' });`,
      gateway,
      accounts,
    );
    const path = `/deployments/${deployment.id}`;
    gateway.outcomes = [
      { status: "filled", oid: 1, cloid: "filled", filledSize: "0.001", avgPx: "85000" },
    ];
    vi.setSystemTime(afterClose(1));
    await publishCoverage(afterClose(1));
    await runDurableObjectAlarm(owner);

    // 所有者在交易所上手动加仓：两分钟对账都对不上 → 仓位偏差暂停
    const manualAt = afterClose(1) + 60_000;
    accounts.position = "0.002";
    accounts.entryPrice = "85500";
    accounts.accountFills = [
      {
        tid: 100,
        oid: 999,
        coin: "BTC",
        px: "86000",
        sz: "0.001",
        side: "buy",
        time: manualAt,
        fee: "0.04",
        builderFee: "0",
      },
    ];
    vi.setSystemTime(manualAt + 5_000);
    await runDurableObjectAlarm(owner);
    vi.setSystemTime(manualAt + 65_000);
    await runDurableObjectAlarm(owner);
    expect(await call("GET", path, FRANK.mobile)).toMatchObject({
      json: { deployment: { status: "paused", pauseReason: "drift" } },
    });

    vi.spyOn(accounts, "positionSize").mockRejectedValueOnce(new LiveAccountReadBusyError(37));
    expect(await call("POST", `${path}/stop`, FRANK.mobile, { position: "keep" })).toMatchObject({
      status: 503,
      json: { error: "ACCOUNT_READ_BUSY", retryAfter: 37 },
    });
    expect(await call("GET", path, FRANK.mobile)).toMatchObject({
      json: { deployment: { status: "paused", pauseReason: "drift" } },
    });
    vi.spyOn(accounts, "openPosition").mockRejectedValueOnce(new LiveAccountReadBusyError(23));
    expect(await call("POST", `${path}/resume`, FRANK.mobile)).toMatchObject({
      status: 503,
      json: { error: "ACCOUNT_READ_BUSY", retryAfter: 23 },
    });

    expect(await call("POST", `${path}/resume`, FRANK.mobile)).toEqual({
      status: 409,
      json: {
        error: "POSITION_DRIFT",
        detail:
          "the position on the exchange differs from the deployment's record; resume with the actual position or stop the deployment",
        recorded: { size: "0.001", entryPrice: "85000" },
        actual: { size: "0.002", entryPrice: "85500" },
      },
    });
    expect(await call("POST", `${path}/resume`, FRANK.mobile, { drift: "recorded" })).toMatchObject(
      { status: 400 },
    );
    expect(await call("POST", `${path}/resume`, FRANK.mobile, { drift: "actual" })).toMatchObject({
      status: 200,
      json: { deployment: { status: "running", pauseReason: null } },
    });
    await runInDurableObject(owner, async (_, state) => {
      expect(
        createSqliteDeploymentRepository(state.storage).snapshot(deployment.id)?.live?.ledger
          .position,
      ).toMatchObject({ size: "0.002", entryPrice: "85500" });
    });
  } finally {
    vi.useRealTimers();
  }
});

/** 第四个用户：只有手机会话。 */
const GRACE = { id: "99999999-9999-4999-8999-999999999999", mobile: "g".repeat(43) };

it("HTTP 下单结果不明（SIGLA-2049）：暂停后没查清恢复 409，分钟对账按 cloid 查清后才能恢复", async () => {
  const gateway = new FakeLiveTradingGateway();
  const accounts = new FakeLiveAccountReader();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  try {
    const { owner, deployment } = await startLive(
      GRACE,
      `state.n = (typeof state.n === 'number' ? state.n : 0) + 1; if (state.n === ${WARM_BARS} + 1) strategy.entry('L', 'long', { qty: 0.001, qty_type: 'fixed' });`,
      gateway,
      accounts,
    );
    const path = `/deployments/${deployment.id}`;
    const cloid = `0x${"1".repeat(32)}`;
    gateway.outcomes = [{ status: "unknown", cloid }];
    vi.setSystemTime(afterClose(1));
    await publishCoverage(afterClose(1));
    await runDurableObjectAlarm(owner);
    expect(await call("GET", path, GRACE.mobile)).toMatchObject({
      json: { deployment: { status: "paused", pauseReason: "unknown" } },
    });

    expect(await call("POST", `${path}/resume`, GRACE.mobile)).toEqual({
      status: 409,
      json: {
        error: "OUTCOME_UNKNOWN",
        detail:
          "an order's outcome is still unknown; the deployment can resume once it has been reconciled with the exchange",
      },
    });

    // HL 上那张单被拒了：分钟对账查清，什么都不记
    accounts.orderStatuses = { [cloid]: { oid: 7, status: "perpMarginRejected" } };
    vi.setSystemTime(afterClose(1) + 65_000);
    await runDurableObjectAlarm(owner);
    expect(await call("POST", `${path}/resume`, GRACE.mobile)).toMatchObject({
      status: 200,
      json: { deployment: { status: "running" } },
    });
  } finally {
    vi.useRealTimers();
  }
});

/** 第五个用户：只有手机会话。 */
const HEIDI = { id: "77777777-7777-4777-8777-777777777777", mobile: "h".repeat(43) };

it("HTTP 委托不在有效状态（SIGLA-2050）：恢复 409 DELEGATION_INACTIVE，离到期不到 24 小时 409 DELEGATION_EXPIRING；kill switch 拉着 409 KILL_SWITCH（SIGLA-2051）", async () => {
  const gateway = new FakeLiveTradingGateway();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  try {
    const { deployment } = await startLive(
      HEIDI,
      "state.n = (typeof state.n === 'number' ? state.n : 0) + 1;",
      gateway,
    );
    const path = `/deployments/${deployment.id}`;
    expect(await call("POST", `${path}/pause`, HEIDI.mobile)).toMatchObject({ status: 200 });

    gateway.state = { ...gateway.state, delegation: { status: "inactive", validUntil: null } };
    expect(await call("POST", `${path}/resume`, HEIDI.mobile)).toEqual({
      status: 409,
      json: {
        error: "DELEGATION_INACTIVE",
        detail: "activate or renew bot trading on your phone first",
      },
    });
    gateway.state = {
      ...gateway.state,
      delegation: { status: "active", validUntil: START + 3_600_000 },
    };
    expect(await call("POST", `${path}/resume`, HEIDI.mobile)).toMatchObject({
      status: 409,
      json: { error: "DELEGATION_EXPIRING" },
    });
    // Bot 的 kill switch 还拉着（SIGLA-2051）
    gateway.state = {
      ...gateway.state,
      delegation: { status: "active", validUntil: null },
      policy: { ...gateway.state.policy, killSwitch: true },
    };
    expect(await call("POST", `${path}/resume`, HEIDI.mobile)).toEqual({
      status: 409,
      json: {
        error: "KILL_SWITCH",
        detail: "bot trading is stopped (kill switch); turn it back on in Bot settings first",
      },
    });
  } finally {
    vi.useRealTimers();
  }
});
