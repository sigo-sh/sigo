import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Address } from "../address";
import { FakeSubscriptionClient } from "../testing/FakeSubscriptionClient";
import type { HyperliquidRealtime } from "./HyperliquidRealtime";
import { subscribeHyperliquidNotifications } from "./notificationSubscription";

const ALICE: Address = "0x0000000000000000000000000000000000000001";
const BOB: Address = "0x0000000000000000000000000000000000000002";

describe("subscribeHyperliquidNotifications", () => {
  let fakeSubscriptionClient: FakeSubscriptionClient;
  let realtime: HyperliquidRealtime;

  beforeEach(() => {
    fakeSubscriptionClient = new FakeSubscriptionClient();
    realtime = fakeSubscriptionClient.realtime();
  });

  it("同一账户的消费者共享一份 notification wire subscription", async () => {
    const first = vi.fn();
    const second = vi.fn();

    const stopFirst = subscribeHyperliquidNotifications(realtime, ALICE, first);
    const stopSecond = subscribeHyperliquidNotifications(realtime, ALICE, second);
    await vi.waitFor(() =>
      expect(fakeSubscriptionClient.opened).toEqual([`notification:${ALICE}`]),
    );

    fakeSubscriptionClient.push("notification", { user: ALICE }, { notification: "Order filled" });
    expect(first).toHaveBeenCalledWith({ notification: "Order filled" });
    expect(second).toHaveBeenCalledWith({ notification: "Order filled" });

    stopFirst();
    expect(fakeSubscriptionClient.closed).toEqual([]);
    stopSecond();
    await vi.waitFor(() =>
      expect(fakeSubscriptionClient.closed).toEqual([`notification:${ALICE}`]),
    );
  });

  it("不同账户独立绑定，退订旧账户后不再投递旧帧", async () => {
    const listener = vi.fn();

    const stopAlice = subscribeHyperliquidNotifications(realtime, ALICE, listener);
    await vi.waitFor(() =>
      expect(fakeSubscriptionClient.activeKeys()).toEqual([`notification:${ALICE}`]),
    );
    stopAlice();
    await vi.waitFor(() => expect(fakeSubscriptionClient.activeKeys()).toEqual([]));

    const stopBob = subscribeHyperliquidNotifications(realtime, BOB, listener);
    await vi.waitFor(() =>
      expect(fakeSubscriptionClient.activeKeys()).toEqual([`notification:${BOB}`]),
    );
    fakeSubscriptionClient.push("notification", { user: ALICE }, { notification: "Stale fill" });
    fakeSubscriptionClient.push("notification", { user: BOB }, { notification: "Live fill" });

    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith({ notification: "Live fill" });
    stopBob();
  });
});
