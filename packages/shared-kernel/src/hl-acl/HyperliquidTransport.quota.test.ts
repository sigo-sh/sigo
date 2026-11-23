import { describe, expect, it, vi } from "vitest";

import { channelUserOfKey } from "./channelCadence";
import {
  HyperliquidTransport,
  SubscriptionQuotaExceeded,
  type OpenSubscription,
} from "./HyperliquidTransport";

/** 立即 ack、退订立即确认的 fake channel。 */
const okOpen: OpenSubscription = () => Promise.resolve({ unsubscribe: () => Promise.resolve() });

function user(n: number): string {
  return `0x${n.toString(16).padStart(40, "0")}`;
}

/** 让 open / unsubscribe 的 promise 链与微任务跑完。 */
async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
}

describe("channelUserOfKey", () => {
  it("取 user-specific key 里的地址段并小写；非 user channel 为 undefined", () => {
    const upper = `0x${"AB".repeat(20)}`;
    expect(channelUserOfKey(`spotState:${upper}`)).toBe(upper.toLowerCase());
    expect(channelUserOfKey(`openOrders:ALL_DEXS:${user(1)}`)).toBe(user(1));
    expect(channelUserOfKey(`activeAssetData:${user(2)}:BTC`)).toBe(user(2));
    expect(channelUserOfKey("l2Book:BTC")).toBeUndefined();
    expect(channelUserOfKey("allMids")).toBeUndefined();
  });
});

describe("HyperliquidTransport 订阅配额（ADR-0324 决定 5）", () => {
  it("第 11 个 unique user 被拒：errorHandler 收到 SubscriptionQuotaExceeded，key 为 lost", async () => {
    const t = new HyperliquidTransport();
    for (let n = 1; n <= 10; n += 1) t.shared(`clearinghouseState:${user(n)}`, okOpen, vi.fn());
    await flush();

    const open = vi.fn(okOpen);
    const onError = vi.fn();
    const key = `clearinghouseState:${user(11)}`;
    t.shared(key, open, vi.fn(), onError);
    await flush();

    expect(open).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledTimes(1);
    const error: unknown = onError.mock.calls[0]?.[0];
    expect(error).toBeInstanceOf(SubscriptionQuotaExceeded);
    expect(error).toMatchObject({ key, quota: "users", limit: 10 });
    // 壳上报带上下文：哪个 key / user、当前计数（SIG-50 R8）。
    expect((error as SubscriptionQuotaExceeded).toLogContext()).toEqual({
      key,
      user: user(11),
      quota: "users",
      inUse: 10,
      limit: 10,
    });
    expect(t.freshnessOf(key).getSnapshot()).toBe("lost");
  });

  it("同一 user 的多条 channel 只计一次", async () => {
    const t = new HyperliquidTransport();
    for (let n = 1; n <= 10; n += 1) t.shared(`clearinghouseState:${user(n)}`, okOpen, vi.fn());
    const onError = vi.fn();
    t.shared(`spotState:${user(1)}`, okOpen, vi.fn(), onError);
    t.shared(`openOrders:ALL_DEXS:${user(2)}`, okOpen, vi.fn(), onError);
    t.shared(`activeAssetData:${user(3)}:BTC`, okOpen, vi.fn(), onError);
    // 非 user-specific 的 channel 不占 user 名额。
    t.shared("l2Book:BTC", okOpen, vi.fn(), onError);
    await flush();

    expect(onError).not.toHaveBeenCalled();
    expect(t.activeChannelCount()).toBe(14);
  });

  it("退订后名额释放（SDK 退订确认即释放），新 user 可订", async () => {
    const t = new HyperliquidTransport();
    const offs = Array.from({ length: 10 }, (_, i) =>
      t.shared(`clearinghouseState:${user(i + 1)}`, okOpen, vi.fn()),
    );
    await flush();
    offs[0]?.();
    await flush();

    const onError = vi.fn();
    const key = `clearinghouseState:${user(11)}`;
    t.shared(key, okOpen, vi.fn(), onError);
    await flush();

    expect(onError).not.toHaveBeenCalled();
    expect(t.freshnessOf(key).getSnapshot()).toBe("fresh");
  });

  it("退订确认前名额仍占用（释放跟着 SDK 退订确认走）", async () => {
    const t = new HyperliquidTransport();
    let confirmUnsubscribe: () => void = () => undefined;
    const slowClose: OpenSubscription = () =>
      Promise.resolve({
        unsubscribe: () =>
          new Promise<void>((resolve) => {
            confirmUnsubscribe = resolve;
          }),
      });
    const first = t.shared(`clearinghouseState:${user(1)}`, slowClose, vi.fn());
    for (let n = 2; n <= 10; n += 1) t.shared(`clearinghouseState:${user(n)}`, okOpen, vi.fn());
    await flush();
    first();

    const early = vi.fn();
    const open = vi.fn(okOpen);
    const key = `clearinghouseState:${user(11)}`;
    t.shared(key, open, vi.fn(), early);
    await flush();
    expect(early).toHaveBeenCalledWith(expect.any(SubscriptionQuotaExceeded));
    expect(open).not.toHaveBeenCalled();

    // 退订确认 ⇒ 名额释放 ⇒ 挂起的 key 被放行并真正订阅。
    confirmUnsubscribe();
    await flush();
    expect(open).toHaveBeenCalledTimes(1);
    expect(t.freshnessOf(key).getSnapshot()).toBe("fresh");
  });

  it("第 1001 个订阅被拒", async () => {
    const t = new HyperliquidTransport();
    for (let n = 0; n < 1000; n += 1) t.shared(`candle:C${n}:1m`, okOpen, vi.fn());
    await flush();

    const onError = vi.fn();
    t.shared("candle:EXTRA:1m", okOpen, vi.fn(), onError);
    await flush();

    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        quota: "subscriptions",
        limit: 1000,
        inUse: 1000,
        user: undefined,
      }),
    );
    expect(t.freshnessOf("candle:EXTRA:1m").getSnapshot()).toBe("lost");
    expect(t.activeChannelCount()).toBe(1000);
  });

  it("已存在的 key 加订阅者不占新名额", async () => {
    const t = new HyperliquidTransport({ quota: { maxSubscriptions: 1 } });
    t.shared("l2Book:BTC", okOpen, vi.fn());
    const onError = vi.fn();
    t.shared("l2Book:BTC", okOpen, vi.fn(), onError);
    await flush();
    expect(onError).not.toHaveBeenCalled();
  });

  it("越限经 onQuotaExceeded 上报，同 key 只报一次", async () => {
    const onQuotaExceeded = vi.fn();
    const t = new HyperliquidTransport({ quota: { maxSubscriptions: 1 }, onQuotaExceeded });
    t.shared("l2Book:BTC", okOpen, vi.fn());
    t.shared("l2Book:ETH", okOpen, vi.fn());
    t.shared("l2Book:ETH", okOpen, vi.fn());
    t.shared("l2Book:SOL", okOpen, vi.fn());
    await flush();

    expect(
      onQuotaExceeded.mock.calls.map(([error]) => (error as SubscriptionQuotaExceeded).key),
    ).toEqual(["l2Book:ETH", "l2Book:SOL"]);
  });

  it("被拒后同步退订：不再回调 errorHandler", async () => {
    const t = new HyperliquidTransport({ quota: { maxSubscriptions: 0 } });
    const onError = vi.fn();
    const off = t.shared("l2Book:BTC", okOpen, vi.fn(), onError);
    off();
    await flush();
    expect(onError).not.toHaveBeenCalled();
  });

  it("名额腾出后重订同一 key：lost 清除", async () => {
    const t = new HyperliquidTransport({ quota: { maxSubscriptions: 1 } });
    const holder = t.shared("l2Book:BTC", okOpen, vi.fn());
    t.shared("l2Book:ETH", okOpen, vi.fn());
    await flush();
    expect(t.freshnessOf("l2Book:ETH").getSnapshot()).toBe("lost");

    holder();
    await flush();
    t.shared("l2Book:ETH", okOpen, vi.fn());
    await flush();
    expect(t.freshnessOf("l2Book:ETH").getSnapshot()).toBe("fresh");
  });

  describe("挂起与放行（SIG-50 R1）", () => {
    function setup(maxSubscriptions = 1) {
      const onQuotaExceeded = vi.fn();
      const t = new HyperliquidTransport({ quota: { maxSubscriptions }, onQuotaExceeded });
      return { t, onQuotaExceeded };
    }

    it("被拒订阅挂起：名额腾出后自动打开，帧投递给原 handler，lost 清除", async () => {
      const { t } = setup();
      const holder = t.shared("l2Book:BTC", okOpen, vi.fn());
      let emit: (raw: unknown) => void = () => undefined;
      const open = vi.fn<OpenSubscription>((e) => {
        emit = e;
        return okOpen(e, { onError: vi.fn() });
      });
      const handler = vi.fn();
      t.shared("l2Book:ETH", open, handler, vi.fn());
      await flush();
      expect(open).not.toHaveBeenCalled();
      expect(t.freshnessOf("l2Book:ETH").getSnapshot()).toBe("lost");

      holder();
      await flush();
      expect(open).toHaveBeenCalledTimes(1);
      expect(t.freshnessOf("l2Book:ETH").getSnapshot()).toBe("fresh");
      emit({ frame: 1 });
      expect(handler).toHaveBeenCalledWith({ frame: 1 });
    });

    it("后来者加入挂起的 key 一起挂起：同收错误，不会出现一个 fresh 一个收不到帧", async () => {
      const { t } = setup();
      const holder = t.shared("l2Book:BTC", okOpen, vi.fn());
      const first = vi.fn();
      const second = vi.fn();
      const firstError = vi.fn();
      const secondError = vi.fn();
      let emit: (raw: unknown) => void = () => undefined;
      const open: OpenSubscription = (e) => {
        emit = e;
        return okOpen(e, { onError: vi.fn() });
      };
      t.shared("l2Book:ETH", open, first, firstError);
      t.shared("l2Book:ETH", open, second, secondError);
      await flush();
      expect(firstError).toHaveBeenCalledWith(expect.any(SubscriptionQuotaExceeded));
      expect(secondError).toHaveBeenCalledWith(expect.any(SubscriptionQuotaExceeded));
      expect(t.freshnessOf("l2Book:ETH").getSnapshot()).toBe("lost");

      holder();
      await flush();
      emit("x");
      expect(first).toHaveBeenCalledWith("x");
      expect(second).toHaveBeenCalledWith("x");
    });

    it("挂起的末个消费者退订：记录删除，没人订阅时为 stale；不占名额", async () => {
      const { t } = setup();
      t.shared("l2Book:BTC", okOpen, vi.fn());
      const off = t.shared("l2Book:ETH", okOpen, vi.fn());
      await flush();
      expect(t.freshnessOf("l2Book:ETH").getSnapshot()).toBe("lost");
      expect(t.activeChannelCount()).toBe(1);

      off();
      expect(t.freshnessOf("l2Book:ETH").getSnapshot()).toBe("stale");
    });

    it("挂起期间有新鲜度订阅者：退订后转 stale 并通知", async () => {
      const { t } = setup();
      t.shared("l2Book:BTC", okOpen, vi.fn());
      const off = t.shared("l2Book:ETH", okOpen, vi.fn());
      const source = t.freshnessOf("l2Book:ETH");
      const listener = vi.fn();
      source.subscribe(listener);
      off();
      expect(source.getSnapshot()).toBe("stale");
      expect(listener).toHaveBeenCalled();
    });

    it("订阅成功后再越限会重新上报", async () => {
      const { t, onQuotaExceeded } = setup();
      const holder = t.shared("l2Book:BTC", okOpen, vi.fn());
      const eth = t.shared("l2Book:ETH", okOpen, vi.fn());
      await flush();
      expect(onQuotaExceeded).toHaveBeenCalledTimes(1);

      holder();
      await flush(); // ETH 放行并订阅成功
      eth();
      await flush();
      t.shared("l2Book:BTC", okOpen, vi.fn());
      await flush();
      t.shared("l2Book:ETH", okOpen, vi.fn());
      await flush();
      expect(onQuotaExceeded).toHaveBeenCalledTimes(2);
    });

    it("非瞬时失效的 lost：拿着失效订阅的消费者全部退订后不再报 lost", async () => {
      const t = new HyperliquidTransport();
      const off = t.shared(
        "l2Book:BTC",
        () => Promise.reject(new Error("Invalid subscription")),
        vi.fn(),
        vi.fn(),
      );
      await flush();
      expect(t.freshnessOf("l2Book:BTC").getSnapshot()).toBe("lost");
      off();
      expect(t.freshnessOf("l2Book:BTC").getSnapshot()).toBe("stale");
    });
  });

  describe("后台订阅给前台留 user 名额（SIG-50 R2）", () => {
    it("后台只申请到 maxUsers − 1 个 unique user，前台仍能拿到第 10 个", async () => {
      const t = new HyperliquidTransport();
      const backgroundError = vi.fn();
      for (let n = 1; n <= 10; n += 1) {
        t.shared(`clearinghouseState:${user(n)}`, okOpen, vi.fn(), backgroundError, {
          background: true,
        });
      }
      await flush();
      expect(backgroundError).toHaveBeenCalledTimes(1);
      expect(backgroundError).toHaveBeenCalledWith(
        expect.objectContaining({ key: `clearinghouseState:${user(10)}`, limit: 9 }),
      );

      const selfError = vi.fn();
      const self = `clearinghouseState:${user(100)}`;
      t.shared(self, okOpen, vi.fn(), selfError);
      await flush();
      expect(selfError).not.toHaveBeenCalled();
      expect(t.freshnessOf(self).getSnapshot()).toBe("fresh");
    });

    it("放行顺序前台优先：同时挂起时腾出的名额先给前台", async () => {
      const t = new HyperliquidTransport({ quota: { maxSubscriptions: 1 } });
      const holder = t.shared("l2Book:A", okOpen, vi.fn());
      // 后台先挂起，前台后挂起。
      t.shared("l2Book:B", okOpen, vi.fn(), undefined, { background: true });
      t.shared("l2Book:C", okOpen, vi.fn());
      await flush();
      expect(t.freshnessOf("l2Book:B").getSnapshot()).toBe("lost");
      expect(t.freshnessOf("l2Book:C").getSnapshot()).toBe("lost");

      holder();
      await flush();
      expect(t.freshnessOf("l2Book:C").getSnapshot()).toBe("fresh");
      expect(t.freshnessOf("l2Book:B").getSnapshot()).toBe("lost");
    });

    it("前台消费者加入后台 key 即按前台口径算", async () => {
      const t = new HyperliquidTransport({ quota: { maxUsers: 1 } });
      const key = `spotState:${user(1)}`;
      t.shared(key, okOpen, vi.fn(), undefined, { background: true });
      await flush();
      expect(t.freshnessOf(key).getSnapshot()).toBe("lost");

      t.shared(key, okOpen, vi.fn());
      await flush();
      expect(t.freshnessOf(key).getSnapshot()).toBe("fresh");
    });
  });
});
