import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  asAddress,
  HyperliquidTransport,
  type Address,
  type OpenSubscription,
} from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import { VaultAccountActivityRepository } from "./VaultAccountActivityRepository";

function address(n: number): Address {
  return asAddress(`0x${n.toString(16).padStart(40, "0")}`);
}

// 2026-10-05 mainnet `openOrders` 订阅帧中的一条（与 vaultActivityWire.test.ts 同源）。
const WIRE_ORDER = {
  coin: "AVAX",
  side: "B",
  limitPx: "10.871",
  sz: "20.07",
  oid: 565487553809,
  timestamp: 1791176209436,
  triggerCondition: "N/A",
  isTrigger: false,
  triggerPx: "0.0",
  children: [],
  isPositionTpsl: false,
  reduceOnly: false,
  orderType: "Limit",
  origSz: "20.07",
  tif: "Alo",
  cloid: null,
};

const okOpen: OpenSubscription = () => Promise.resolve({ unsubscribe: () => Promise.resolve() });

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

function setup(maxUsers: number) {
  const subscriptions = new FakeSubscriptionClient();
  const transport = new HyperliquidTransport({ quota: { maxUsers } });
  const info = {
    frontendOpenOrders: vi.fn(async () => [WIRE_ORDER]),
    historicalOrders: vi.fn(),
    twapHistory: vi.fn(),
    userTwapSliceFills: vi.fn(),
    userFills: vi.fn(),
    userFunding: vi.fn(),
    userNonFundingLedgerUpdates: vi.fn(),
  };
  const repo = new VaultAccountActivityRepository({
    info,
    transport,
    subscriptionClient: subscriptions.client,
  });
  return { subscriptions, transport, info, repo };
}

describe("VaultAccountActivityRepository WS lost 处置（SIG-50 R4）", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("挂单被配额挂起：改 HTTP 轮询 frontendOpenOrders，有数据且标 fresh", async () => {
    // maxUsers 1 ⇒ 后台订阅一个 user 都拿不到（留给自身账户）。
    const { info, repo } = setup(1);
    const onFrame = vi.fn();
    repo.subscribe("openOrders", [address(1)], onFrame);
    await flush();
    await flush();

    expect(info.frontendOpenOrders).toHaveBeenCalledWith({ user: address(1) });
    expect(onFrame).toHaveBeenCalledWith(
      address(1),
      expect.objectContaining({ orders: [expect.objectContaining({ oid: 565487553809 })] }),
    );
    expect(repo.freshnessOf("openOrders", address(1)).getSnapshot()).toBe("fresh");

    await vi.advanceTimersByTimeAsync(10_000);
    expect(info.frontendOpenOrders).toHaveBeenCalledTimes(2);
  });

  it("挂起被放行、首个 WS 帧到即停轮询", async () => {
    const { subscriptions, transport, info, repo } = setup(2);
    const holder = transport.shared(`clearinghouseState:${address(99)}`, okOpen, vi.fn());
    const onFrame = vi.fn();
    repo.subscribe("openOrders", [address(1)], onFrame);
    await flush();
    await flush();
    expect(info.frontendOpenOrders).toHaveBeenCalledTimes(1);

    holder();
    await flush();
    subscriptions.push("openOrders", { user: address(1) }, { user: address(1), orders: [] });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(info.frontendOpenOrders).toHaveBeenCalledTimes(1);
    expect(onFrame).toHaveBeenLastCalledWith(address(1), { orders: [], isTruncated: false });
  });

  it("无 HTTP 源的流（twapStates）被挂起：新鲜度透出 lost，不发 info 请求", async () => {
    const { info, repo } = setup(1);
    const freshness = repo.freshnessOf("twapStates", address(1));
    const onChange = vi.fn();
    freshness.subscribe(onChange);
    const off = repo.subscribe("twapStates", [address(1)], vi.fn());
    await flush();

    expect(freshness.getSnapshot()).toBe("lost");
    expect(onChange).toHaveBeenCalled();
    expect(Object.values(info).every((fn) => fn.mock.calls.length === 0)).toBe(true);

    off();
    expect(freshness.getSnapshot()).toBe("stale");
  });

  it("退订后停止轮询", async () => {
    const { info, repo } = setup(1);
    const off = repo.subscribe("openOrders", [address(1)], vi.fn());
    await flush();
    await flush();
    off();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(info.frontendOpenOrders).toHaveBeenCalledTimes(1);
  });
});
