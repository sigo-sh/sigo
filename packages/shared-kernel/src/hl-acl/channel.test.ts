/**
 * channel（bindChannels）：decode 命中/过滤、args 透传、经真 transport 的 refcount 复用。
 * 配真 HyperliquidTransport + FakeSubscriptionClient——一条测覆盖 seam + transport 生命周期。
 */
import { describe, expect, it, vi } from "vitest";

import { FakeSubscriptionClient } from "../testing/FakeSubscriptionClient";
import { bindChannels, type ChannelSpec } from "./channel";
import { HyperliquidTransport } from "./HyperliquidTransport";

interface Book {
  readonly coin: string;
  readonly bestBid: string;
}

/** l2Book-like spec：按 coin 过滤，映射出 bestBid。 */
const bookSpec: ChannelSpec<string, Book> = {
  key: (coin) => `l2Book:${coin}`,
  open: (client, coin, emit, options) => client.l2Book({ coin }, (d) => emit(d), options),
  decode: (raw, coin) => {
    const p = raw as { coin?: string; levels?: readonly [ReadonlyArray<{ px: string }>, unknown] };
    if (p.coin !== coin || !p.levels) return undefined;
    return { coin: p.coin, bestBid: p.levels[0][0]?.px ?? "" };
  },
};

function harness() {
  const transport = new HyperliquidTransport();
  const fake = new FakeSubscriptionClient();
  return { transport, fake, channel: bindChannels(transport, fake.client) };
}

describe("bindChannels", () => {
  it("decode 命中 → cb 收到映射值", () => {
    const { fake, channel } = harness();
    const seen: Book[] = [];
    const off = channel(bookSpec, "ETH", (b) => seen.push(b));

    fake.push("l2Book", { coin: "ETH" }, { coin: "ETH", levels: [[{ px: "3000" }], []] });

    expect(seen).toEqual([{ coin: "ETH", bestBid: "3000" }]);
    off();
  });

  it("decode 返 undefined → 过滤掉，cb 不调用（帧属别的 coin）", () => {
    const { fake, channel } = harness();
    const cb = vi.fn();
    const off = channel(bookSpec, "ETH", cb);

    // 底层 fan-out 会把该 coin channel 的帧交给 handler；decode 按 coin 不匹配丢弃
    fake.push("l2Book", { coin: "ETH" }, { coin: "BTC", levels: [[{ px: "9" }], []] });
    // levels 缺失也丢弃
    fake.push("l2Book", { coin: "ETH" }, { coin: "ETH" });

    expect(cb).not.toHaveBeenCalled();
    off();
  });

  it("args 透传给 key/open/decode：不同 coin = 不同底层订阅", () => {
    const { fake, channel } = harness();
    const eth: Book[] = [];
    const btc: Book[] = [];
    const offEth = channel(bookSpec, "ETH", (b) => eth.push(b));
    const offBtc = channel(bookSpec, "BTC", (b) => btc.push(b));

    expect(fake.activeKeys().sort()).toEqual(["l2Book:BTC", "l2Book:ETH"]);

    fake.push("l2Book", { coin: "ETH" }, { coin: "ETH", levels: [[{ px: "1" }], []] });
    fake.push("l2Book", { coin: "BTC" }, { coin: "BTC", levels: [[{ px: "2" }], []] });

    expect(eth).toEqual([{ coin: "ETH", bestBid: "1" }]);
    expect(btc).toEqual([{ coin: "BTC", bestBid: "2" }]);
    offEth();
    offBtc();
  });

  it("同 spec+args 复用一份底层订阅（transport refcount），末个 release 才退订", async () => {
    const { transport, fake, channel } = harness();
    const off1 = channel(bookSpec, "ETH", vi.fn());
    const off2 = channel(bookSpec, "ETH", vi.fn());

    expect(fake.opened).toEqual(["l2Book:ETH"]); // 只开一份
    expect(transport.activeChannelCount()).toBe(1);

    // 底层 open 是 Promise：pump 微任务让 transport 记下已 resolve 的 sub，
    // 之后 release 才能同步关掉（否则走 pending-closed 路径，异步关闭）。
    await Promise.resolve();
    await Promise.resolve();

    off1();
    expect(fake.closed).toEqual([]); // 还有一个订阅者
    off2();
    expect(fake.closed).toEqual(["l2Book:ETH"]); // 末个走了才关
  });

  it("底层 open 失败透传给可选 error handler", async () => {
    const { channel } = harness();
    const error = new Error("ws unavailable");
    const onError = vi.fn();
    const failingSpec: ChannelSpec<string, Book> = {
      ...bookSpec,
      open: () => Promise.reject(error),
    };

    channel(failingSpec, "ETH", vi.fn(), onError);
    await Promise.resolve();
    await Promise.resolve();

    expect(onError).toHaveBeenCalledWith(error);
  });
});
