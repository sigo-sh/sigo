import { afterEach, describe, expect, it, vi } from "vitest";

import { FakeSubscriptionClient } from "../../testing/FakeSubscriptionClient";
import { HyperliquidTransport } from "../HyperliquidTransport";
import { HlBookGrouping } from "./HlBookGrouping";
import { createHlRawBookSource } from "./HlRawBookSource";

async function flush(): Promise<void> {
  for (let index = 0; index < 8; index++) await Promise.resolve();
}

describe("HlRawBookSource public wire seam", () => {
  afterEach(() => vi.useRealTimers());

  it.each([
    ["未知envelope", { unknown: {} }],
    ["坏压缩", { c: "not base64!" }],
    ["未知delta shape", { u: {} }],
    ["缺少time", { u: { c: "ETH", l: [[], []], r: [[], []] } }],
    ["非整数time", { u: { c: "ETH", t: 1.5, l: [[], []], r: [[], []] } }],
    ["delta时间回退", { u: { c: "ETH", t: 1, l: [[], []], r: [[], []] } }],
    ["snapshot时间回退", { s: { coin: "ETH", time: 1, levels: [[], []] } }],
    ["侧数错误", { u: { c: "ETH", t: 3, l: [[]], r: [[], []] } }],
    ["删除越界", { u: { c: "ETH", t: 3, l: [[], []], r: [[1], []] } }],
    ["重复删除", { u: { c: "ETH", t: 3, l: [[], []], r: [[0, 0], []] } }],
    ["NaN价格", { u: { c: "ETH", t: 3, l: [[{ p: "abc", s: "1" }], []], r: [[], []] } }],
    ["负数量", { u: { c: "ETH", t: 3, l: [[{ p: "2480", s: "-1" }], []], r: [[], []] } }],
    ["初增量无prior", undefined],
  ])("%s不发布坏状态，重新首s才交付", async (_reason, broken) => {
    const sdk = new FakeSubscriptionClient();
    const source = createHlRawBookSource({
      client: sdk.client,
      transport: new HyperliquidTransport(),
    });
    const next = vi.fn();
    const release = source.retain(
      { rawCoin: "ETH", grouping: HlBookGrouping.significant(5) },
      { next, error: vi.fn() },
    );
    await flush();
    if (broken !== undefined)
      sdk.pushRaw("l2", { s: { coin: "ETH", time: 2, levels: [[{ px: "2480", sz: "2" }], []] } });
    const before = next.mock.calls.length;
    sdk.pushRaw("l2", broken ?? { u: { c: "ETH", t: 3, l: [[], []], r: [[], []] } });
    expect(next).toHaveBeenCalledTimes(before);
    await flush();
    expect(sdk.rawOpened).toHaveLength(2);
    sdk.pushRaw("l2", { s: { coin: "ETH", time: 1, levels: [[{ px: "2479", sz: "3" }], []] } });
    expect(next.mock.lastCall?.[0]).toMatchObject({
      time: 1,
      levels: [[{ px: "2479", sz: "3" }], []],
    });
    release();
    await flush();
  });
  it("同coin切档先等旧unsubscribe ack，保留logical retain-new/release-old", async () => {
    const sdk = new FakeSubscriptionClient();
    const source = createHlRawBookSource({
      client: sdk.client,
      transport: new HyperliquidTransport(),
    });
    const first = source.retain(
      { rawCoin: "ETH", grouping: HlBookGrouping.significant(5) },
      { next: vi.fn(), error: vi.fn() },
    );
    await flush();
    const finishClose = sdk.deferClose("l2", { c: "ETH", s: 5 });
    const next = vi.fn();
    const second = source.retain(
      { rawCoin: "ETH", grouping: HlBookGrouping.significant(3) },
      { next, error: vi.fn() },
    );
    first();
    await flush();
    expect(sdk.rawOpened.map(({ payload }) => payload)).toEqual([{ type: "l2", c: "ETH", s: 5 }]);
    finishClose();
    await flush();
    expect(sdk.rawOpened.map(({ payload }) => payload)).toEqual([
      { type: "l2", c: "ETH", s: 5 },
      { type: "l2", c: "ETH", s: 3 },
    ]);
    sdk.pushRaw("l2", { u: { c: "BTC", t: 10, l: [[], []], r: [[], []] } });
    expect(next).not.toHaveBeenCalled();
    sdk.pushRaw("l2", {
      s: {
        coin: "ETH",
        time: 10,
        levels: [[{ px: "2480.0", sz: "2.0" }], [{ px: "2490.0", sz: "1.0" }]],
      },
    });
    expect(next).toHaveBeenCalledOnce();
    second();
    await flush();
    expect(sdk.activeKeys()).toEqual([]);
  });

  it("坏链串行resync，滚动窗口第三次降为既有full feed，重试返回原descriptor", async () => {
    const sdk = new FakeSubscriptionClient();
    const transport = new HyperliquidTransport();
    const source = createHlRawBookSource({ client: sdk.client, transport, socket: sdk.socket });
    const financial = vi.fn();
    const releaseInput = transport.shared(
      "l2Book:ETH",
      (emit, options) => sdk.client.l2Book({ coin: "ETH" }, emit, options),
      financial,
    );
    const next = vi.fn();
    const status = vi.fn();
    const request = { rawCoin: "ETH", grouping: HlBookGrouping.significant(3) };
    const release = source.retain(request, { next, error: vi.fn(), status });
    await flush();
    for (let index = 0; index < 3; index++) {
      sdk.pushRaw("l2", { u: { c: "ETH", t: 10, l: [[], []], r: [[], []] } });
      await flush();
    }
    expect(status).toHaveBeenCalledTimes(3);
    expect(sdk.rawOpened).toHaveLength(3);
    expect(sdk.opened.filter((key) => key === "l2Book:ETH")).toHaveLength(1);
    const book = {
      coin: "ETH",
      time: 10,
      levels: [[{ px: "2480", sz: "2" }], [{ px: "2490", sz: "1" }]],
    };
    sdk.push("l2Book", { coin: "ETH" }, book);
    expect(financial).toHaveBeenCalledWith(book);
    expect(next.mock.lastCall?.[1]).toEqual({
      mode: "fallback",
      actualGrouping: HlBookGrouping.full(),
    });
    const retry = source.retain({ ...request, retryIncremental: true }, { next, error: vi.fn() });
    release();
    await flush();
    expect(sdk.rawOpened).toHaveLength(4);
    expect(financial).toHaveBeenCalledTimes(1);
    sdk.pushRaw("l2", { s: book });
    expect(next.mock.lastCall?.[1]).toEqual({
      mode: "incremental",
      actualGrouping: request.grouping,
    });
    retry();
    releaseInput();
    await flush();
    expect(sdk.activeKeys()).toEqual([]);
  });

  it("socket新epoch清prior，旧delta不接旧快照，重建首s可早于旧epoch", async () => {
    const sdk = new FakeSubscriptionClient();
    const source = createHlRawBookSource({
      client: sdk.client,
      transport: new HyperliquidTransport(),
      socket: sdk.socket,
    });
    const next = vi.fn();
    const release = source.retain(
      { rawCoin: "ETH", grouping: HlBookGrouping.significant(5) },
      { next, error: vi.fn() },
    );
    await flush();
    const snapshot = { coin: "ETH", time: 100, levels: [[{ px: "2480", sz: "2" }], []] };
    sdk.pushRaw("l2", { s: snapshot });
    sdk.socket.dispatchEvent(new Event("close"));
    sdk.socket.dispatchEvent(new Event("open"));
    sdk.pushRaw("l2", { s: { ...snapshot, time: 1 } });
    expect(next).toHaveBeenCalledTimes(2);
    expect(sdk.rawOpened).toHaveLength(1);
    release();
    await flush();
  });

  it("订阅拒绝立即full降级，full也拒绝则明确失败", async () => {
    const sdk = new FakeSubscriptionClient();
    sdk.failOpen("l2", { c: "ETH", s: 3 }, new Error("unsupported"));
    sdk.failOpen("l2Book", { coin: "ETH" }, new Error("slow refused"));
    const source = createHlRawBookSource({
      client: sdk.client,
      transport: new HyperliquidTransport(),
    });
    const error = vi.fn();
    const release = source.retain(
      { rawCoin: "ETH", grouping: HlBookGrouping.significant(3) },
      { next: vi.fn(), error },
    );
    await flush();
    await flush();
    expect(error).toHaveBeenCalledWith(new Error("slow refused"));
    release();
    await flush();
  });

  it("首s超时有界恢复而非永久connecting", async () => {
    vi.useFakeTimers();
    const sdk = new FakeSubscriptionClient();
    const source = createHlRawBookSource({
      client: sdk.client,
      transport: new HyperliquidTransport(),
    });
    const release = source.retain(
      { rawCoin: "ETH", grouping: HlBookGrouping.significant(3) },
      { next: vi.fn(), error: vi.fn() },
    );
    await vi.advanceTimersByTimeAsync(30_001);
    expect(sdk.rawOpened).toHaveLength(3);
    expect(sdk.activeKeys()).toEqual(["l2Book:ETH"]);
    release();
    await vi.advanceTimersByTimeAsync(0);
  });

  it("退订未确认必须等新socket epoch；在途撤销的中间档不发wire", async () => {
    const sdk = new FakeSubscriptionClient();
    const restartConnection = vi.fn();
    const source = createHlRawBookSource({
      client: sdk.client,
      transport: new HyperliquidTransport(),
      socket: sdk.socket,
      restartConnection,
    });
    const retain = (significant: number) =>
      source.retain(
        { rawCoin: "ETH", grouping: HlBookGrouping.significant(significant) },
        { next: vi.fn(), error: vi.fn() },
      );
    const first = retain(5);
    await flush();
    sdk.failClose("l2", { c: "ETH", s: 5 }, new Error("ack lost"));
    const second = retain(3);
    first();
    await flush();
    const third = retain(2);
    second();
    await flush();
    expect(restartConnection).toHaveBeenCalledOnce();
    expect(sdk.rawOpened).toHaveLength(1);
    sdk.socket.dispatchEvent(new Event("close"));
    sdk.socket.dispatchEvent(new Event("open"));
    await flush();
    expect(sdk.rawOpened.map(({ payload }) => payload)).toEqual([
      { type: "l2", c: "ETH", s: 5 },
      { type: "l2", c: "ETH", s: 2 },
    ]);
    third();
    await flush();
  });

  it("确认后的拒绝进入full降级，持续多descriptor冲突明确报错", async () => {
    const sdk = new FakeSubscriptionClient();
    const source = createHlRawBookSource({
      client: sdk.client,
      transport: new HyperliquidTransport(),
    });
    const error = vi.fn();
    const first = source.retain(
      { rawCoin: "ETH", grouping: HlBookGrouping.significant(3) },
      { next: vi.fn(), error: vi.fn() },
    );
    const conflicting = source.retain(
      { rawCoin: "ETH", grouping: HlBookGrouping.significant(2) },
      { next: vi.fn(), error },
    );
    await flush();
    expect(error).toHaveBeenCalledWith(new Error("同coin不能同时订阅多个l2 descriptor"));
    sdk.failConfirmed("l2", { c: "ETH", s: 3 }, new Error("unsupported"));
    await flush();
    expect(sdk.activeKeys()).toEqual(["l2Book:ETH"]);
    conflicting();
    first();
    await flush();
  });

  it("首开ACK前普通close导致promise拒绝，重新连接只重试l2", async () => {
    const sdk = new FakeSubscriptionClient();
    const opening = sdk.deferOpen("l2", { c: "ETH", s: 3 });
    const source = createHlRawBookSource({
      client: sdk.client,
      transport: new HyperliquidTransport(),
      socket: sdk.socket,
    });
    const next = vi.fn();
    const release = source.retain(
      { rawCoin: "ETH", grouping: HlBookGrouping.significant(3) },
      { next, error: vi.fn() },
    );
    await flush();
    sdk.socket.dispatchEvent(new Event("close"));
    opening.reject(new Error("WebSocket connection closed"));
    sdk.socket.dispatchEvent(new Event("open"));
    await flush();
    await flush();
    expect(sdk.rawOpened).toHaveLength(2);
    expect(sdk.activeKeys()).toEqual(["l2:ETH:3"]);
    sdk.pushRaw("l2", { s: { coin: "ETH", time: 1, levels: [[], []] } });
    expect(next.mock.lastCall?.[1]).toMatchObject({ mode: "incremental" });
    release();
    await flush();
  });
});
