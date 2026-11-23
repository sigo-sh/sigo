import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { afterEach, expect, it, vi } from "vitest";

import { FakeLiveAccountReader, FakeLiveTradingGateway } from "@sigla/strategy/testing";

import {
  afterClose,
  call,
  publishCoverage,
  START,
  WARM_BARS,
} from "../tests/testing/deploymentWorld";
import { startLive } from "../tests/testing/liveWorld";

// 实盘部署停止后补一次对账（SIGLA-2322）：真 StrategyOwner DO 的 alarm 衔接——停止后排到下一个整分钟后 5 秒，跑一次把平仓那笔
// 换成 HL 实收，之后不再为它醒来。

/** tests/fakeServer.js 里的手机会话。 */
const ALICE = { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", mobile: "a".repeat(43) };

type LiveAccountFill = FakeLiveAccountReader["accountFills"][number];

const hlFill = (overrides: Partial<LiveAccountFill>): LiveAccountFill => ({
  tid: 1,
  oid: 1,
  coin: "BTC",
  px: "85000",
  sz: "0.001",
  side: "buy",
  time: 0,
  fee: "0.04",
  builderFee: "0.004",
  ...overrides,
});

afterEach(() => {
  vi.useRealTimers();
});

it("停止后 alarm 排到下一个整分钟后 5 秒；跑一次后平仓那笔换成实收、不再标暂记，alarm 撤掉", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START);
  const gateway = new FakeLiveTradingGateway();
  const accounts = new FakeLiveAccountReader();
  const { owner, deployment } = await startLive(
    ALICE,
    `state.n = (typeof state.n === 'number' ? state.n : 0) + 1; if (state.n === ${WARM_BARS} + 1) strategy.entry('L', 'long', { qty: 0.001, qty_type: 'fixed' });`,
    gateway,
    accounts,
  );
  // 收盘下单之前还是空仓（空闲部署收盘时先读一次仓位判偏差，SIGLA-2269），之后交易所上和开仓回执一致
  accounts.position = "0.001";
  vi.spyOn(accounts, "openPosition").mockResolvedValueOnce({ size: "0", entryPrice: null });
  gateway.outcomes = [
    { status: "filled", oid: 1, cloid: "open", filledSize: "0.001", avgPx: "85000" },
  ];
  vi.setSystemTime(afterClose(1));
  await publishCoverage(afterClose(1));
  await runDurableObjectAlarm(owner);
  accounts.accountFills = [hlFill({ time: afterClose(1) })];

  const stoppedAt = afterClose(1) + 30_000;
  vi.setSystemTime(stoppedAt);
  gateway.outcomes = [
    { status: "filled", oid: 2, cloid: "close", filledSize: "0.001", avgPx: "86000" },
  ];
  const path = `/deployments/${deployment.id}`;
  expect(await call("POST", `${path}/stop`, ALICE.mobile)).toMatchObject({
    status: 200,
    json: { deployment: { status: "stopped" } },
  });
  accounts.position = "0";
  const settleAt = stoppedAt - (stoppedAt % 60_000) + 65_000;
  expect(await runInDurableObject(owner, (_instance, state) => state.storage.getAlarm())).toBe(
    settleAt,
  );

  accounts.accountFills = [
    hlFill({ time: afterClose(1) }),
    hlFill({ tid: 2, oid: 2, px: "86000", side: "sell", time: stoppedAt, fee: "0.043" }),
  ];
  gateway.requests.length = 0;
  vi.setSystemTime(settleAt);
  await runDurableObjectAlarm(owner);

  const fills = await call<{
    events: { kind: string; fill: { hlFee: string }; settlement?: { provisional: boolean } }[];
  }>("GET", `${path}/events?kind=fill`, ALICE.mobile);
  expect(fills.json.events[0]).toMatchObject({
    kind: "fill",
    fill: { hlFee: "0.039" },
    settlement: { provisional: false },
  });
  expect(gateway.requests).toEqual([]);
  expect(
    await runInDurableObject(owner, (_instance, state) => state.storage.getAlarm()),
  ).toBeNull();
});
