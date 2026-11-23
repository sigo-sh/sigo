import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Address } from "../address";
import { FakeSubscriptionClient } from "../testing/FakeSubscriptionClient";
import { subscribeHyperliquidNewFills, type HyperliquidNewFills } from "./fillEventSubscription";
import type { HyperliquidRealtime } from "./HyperliquidRealtime";

const ALICE: Address = "0x00000000000000000000000000000000000000Aa";
const BOB = "0x0000000000000000000000000000000000000002";

type WireFill = Record<string, unknown>;

const fill = (tid: number, extra: WireFill = {}): WireFill => ({
  coin: "ETH",
  px: "2700",
  sz: "0.01",
  side: "B",
  time: 1_700_000_000_000 + tid,
  oid: 100 + tid,
  hash: `0x${tid.toString(16).padStart(64, "0")}`,
  tid,
  ...extra,
});

const frame = (fills: WireFill[], isSnapshot?: boolean) => ({
  user: ALICE,
  fills,
  ...(isSnapshot === undefined ? {} : { isSnapshot }),
});

const ethFills = (count: number) =>
  Array.from({ length: count }, () => ({ coin: "ETH", isLiquidation: false }));

describe("subscribeHyperliquidNewFills", () => {
  let fakeSubscriptionClient: FakeSubscriptionClient;
  let realtime: HyperliquidRealtime;

  beforeEach(() => {
    fakeSubscriptionClient = new FakeSubscriptionClient();
    realtime = fakeSubscriptionClient.realtime();
  });

  const subscribe = async (listener: (fills: HyperliquidNewFills) => void) => {
    const stop = subscribeHyperliquidNewFills(realtime, ALICE, listener);
    await vi.waitFor(() =>
      expect(fakeSubscriptionClient.activeKeys()).toEqual([`userFills:${ALICE}`]),
    );
    return stop;
  };

  it("snapshot 帧不投递；之后的增量每帧投递一次新 fill", async () => {
    const listener = vi.fn();
    const stop = await subscribe(listener);

    fakeSubscriptionClient.push("userFills", { user: ALICE }, frame([fill(1), fill(2)], true));
    expect(listener).not.toHaveBeenCalled();

    fakeSubscriptionClient.push(
      "userFills",
      { user: ALICE },
      frame([fill(4), fill(5, { coin: "@107" })]),
    );
    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith({
      fills: [
        { coin: "ETH", isLiquidation: false },
        { coin: "@107", isLiquidation: false },
      ],
    });
    stop();
  });

  it("同一笔成交重复到达（含重连 snapshot 回放后）只计一次", async () => {
    const listener = vi.fn();
    const stop = await subscribe(listener);

    fakeSubscriptionClient.push("userFills", { user: ALICE }, frame([fill(1)], true));
    fakeSubscriptionClient.push("userFills", { user: ALICE }, frame([fill(2)]));
    fakeSubscriptionClient.push("userFills", { user: ALICE }, frame([fill(2)]));
    // 重连：SDK 重订阅后 HL 回放 snapshot（含新成交 3 也只记账），随后增量重复到达
    fakeSubscriptionClient.push(
      "userFills",
      { user: ALICE },
      frame([fill(1), fill(2), fill(3)], true),
    );
    fakeSubscriptionClient.push("userFills", { user: ALICE }, frame([fill(3)]));

    expect(listener.mock.calls).toEqual([[{ fills: ethFills(1) }]]);
    stop();
  });

  it("强平 fill 的 tid 退化为 0 时按完整指纹区分，不吞后续强平", async () => {
    const listener = vi.fn();
    const stop = await subscribe(listener);
    const liquidation = { liquidatedUser: ALICE, markPx: "2650", method: "market" };

    fakeSubscriptionClient.push("userFills", { user: ALICE }, frame([], true));
    fakeSubscriptionClient.push(
      "userFills",
      { user: ALICE },
      frame([fill(0, { oid: 1, liquidation })]),
    );
    fakeSubscriptionClient.push(
      "userFills",
      { user: ALICE },
      frame([fill(0, { oid: 2, liquidation })]),
    );

    expect(listener).toHaveBeenCalledTimes(2);
    stop();
  });

  it("isLiquidation：本账户被强平才算；清算对手方的 fill 仍是普通成交", async () => {
    const listener = vi.fn();
    const stop = await subscribe(listener);

    fakeSubscriptionClient.push("userFills", { user: ALICE }, frame([], true));
    fakeSubscriptionClient.push(
      "userFills",
      { user: ALICE },
      frame([
        // liquidatedUser 大小写与订阅地址不同也算本账户
        fill(1, {
          liquidation: { liquidatedUser: ALICE.toLowerCase(), markPx: "1", method: "market" },
        }),
        fill(2, { liquidation: { liquidatedUser: BOB, markPx: "1", method: "backstop" } }),
        // 文档里 liquidatedUser 是可选字段：缺省按本账户
        fill(3, { liquidation: { markPx: "1", method: "market" } }),
      ]),
    );

    expect(listener).toHaveBeenCalledWith({
      fills: [
        { coin: "ETH", isLiquidation: true },
        { coin: "ETH", isLiquidation: false },
        { coin: "ETH", isLiquidation: true },
      ],
    });
    stop();
  });

  it("与 context 的 userFills 订阅共享同一 wire 订阅", async () => {
    const first = vi.fn();
    const second = vi.fn();
    const stopFirst = subscribeHyperliquidNewFills(realtime, ALICE, first);
    const stopSecond = subscribeHyperliquidNewFills(realtime, ALICE, second);
    await vi.waitFor(() => expect(fakeSubscriptionClient.opened).toEqual([`userFills:${ALICE}`]));

    fakeSubscriptionClient.push("userFills", { user: ALICE }, frame([fill(7)]));
    expect(first).toHaveBeenCalledWith({ fills: ethFills(1) });
    expect(second).toHaveBeenCalledWith({ fills: ethFills(1) });

    stopFirst();
    stopSecond();
    await vi.waitFor(() => expect(fakeSubscriptionClient.closed).toEqual([`userFills:${ALICE}`]));
  });
});
