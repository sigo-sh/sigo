/**
 * WS 行情管线流测试（Wave 1 ④）：fake SubscriptionClient 灌帧 → **真** HyperliquidTransport
 * （refcount/fan-out 走真实现）→ PerpsSubscriptionRepository decode → MidsFeed / CoinFeed 终态。
 *
 * 与各层单测的分工：transport 单测验 refcount、decode 单测 fake 掉 transport、feed 单测
 * fake 掉 repo；本文件把三者**组合**起来验——这是切 coin 串台 / 陈数据类 bug 的藏身层。
 *
 * 断线重连本身由 nktkas SDK `WebSocketTransport` 内部托管（见 HyperliquidTransport.ts 头注），
 * 不在我方接缝上；我方拥有且在此覆盖的是 refcount 生命周期（复用/teardown/重订阅帧续灌）。
 *
 * fixture 手工构造，shape 以 HL 官方文档为准（协议回归基线）：
 * https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/websocket/subscriptions
 * - allMids：全量 mids map，**含 spot `@{index}` key**（F1 非典型实现）
 * - l2Book：{ coin, time, levels: [bids[], asks[]]，level = {px, sz, n} }
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HyperliquidTransport, MidsFeed } from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import { PerpsSubscriptionRepository, type L2BookSnapshot } from "../PerpsSubscriptionRepository";
import { createL2BookFeed } from "./marketDataFeeds";

// —— rAF 手动桩驱帧（同 marketDataFeeds.test.ts 模式）——
let frameCb: FrameRequestCallback | null = null;

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frameCb = cb;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    frameCb = null;
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  frameCb = null;
});

function flushFrame(): void {
  const cb = frameCb;
  frameCb = null;
  cb?.(0);
}

function makeHarness() {
  const transport = new HyperliquidTransport();
  const fake = new FakeSubscriptionClient();
  const repo = new PerpsSubscriptionRepository(transport, fake.client);
  return { transport, repo, fake };
}

function l2Frame(coin: string, bidPx: string, bidSz: string): unknown {
  return {
    coin,
    time: 1700000000000,
    levels: [[{ px: bidPx, sz: bidSz, n: 4 }], [{ px: String(Number(bidPx) + 1), sz: "1", n: 2 }]],
  };
}

describe("allMids 流：F1 spot key 共存", () => {
  it("帧含 spot `@{index}` key 时 perps 裸 coin 读取不受污染；release 后保留最后一份 map", () => {
    const { repo, fake } = makeHarness();
    const mids = new MidsFeed((cb) => repo.subscribeAllMids(cb));
    const release = mids.retain();

    // F1：allMids 全量 map 混含 spot `@{index}` key（HL 文档 allMids + spike F1 结论）
    fake.push("allMids", undefined, { mids: { BTC: "60000", ETH: "3000", "@107": "23.456" } });
    flushFrame();

    const state = mids.store.getState();
    expect(state.mids["BTC"]).toBe("60000");
    expect(state.mids["ETH"]).toBe("3000");
    // spot key 原样透传——契约是消费方按裸 coin 名索引，天然只取 perps
    expect(state.mids["@107"]).toBe("23.456");

    // release 只退订，最后一份 map 留着——回屏立刻有参考价，不留空窗。
    release();
    expect(mids.store.getState().mids).toEqual({
      BTC: "60000",
      ETH: "3000",
      "@107": "23.456",
    });
  });
});

describe("l2Book 流：切 coin 隔离（szDecimals 雷区的结构性防线）", () => {
  it("跨 coin 帧被 decode 过滤；切 coin 后新 store 从 initial 起步，旧 coin 数据不可能交给新 market 格式化", () => {
    const { repo, fake } = makeHarness();
    const l2 = createL2BookFeed(repo);

    const releaseEth = l2.retain("ETH");
    fake.push("l2Book", { coin: "ETH" }, l2Frame("ETH", "3000", "12.3456"));
    flushFrame();
    expect(l2.storeFor("ETH").getState().snapshot).toMatchObject({
      coin: "ETH",
      bids: [{ px: "3000", sz: "12.3456" }],
    });

    // 串台帧：ETH channel 上出现 coin=BTC 的帧（迟到/异常）→ decode 按 coin 丢弃，store 不动
    fake.push("l2Book", { coin: "ETH" }, l2Frame("BTC", "60000", "0.5"));
    flushFrame();
    expect(l2.storeFor("ETH").getState().snapshot?.coin).toBe("ETH");

    // 切 coin：ETH 释放即重置；BTC 必须从 initial 起步——
    // 历史崩溃（旧 coin 数据按新 coin szDecimals 截断到 0）在此结构性不可能复现
    releaseEth();
    expect(l2.storeFor("ETH").getState().snapshot).toBeUndefined();

    const releaseBtc = l2.retain("BTC");
    expect(l2.storeFor("BTC").getState().snapshot).toBeUndefined();
    fake.push("l2Book", { coin: "BTC" }, l2Frame("BTC", "60000", "0.504"));
    flushFrame();
    expect(l2.storeFor("BTC").getState().snapshot).toMatchObject({
      coin: "BTC",
      bids: [{ px: "60000", sz: "0.504" }],
    });

    releaseBtc();
  });
});

describe("l2Book 流：refcount 生命周期（重连语义中我方拥有的部分）", () => {
  it("同 channel 双订阅复用一份底层订阅；末个退订才关；重订阅开新订阅且帧续灌", async () => {
    const { transport, repo, fake } = makeHarness();

    const got1: L2BookSnapshot[] = [];
    const got2: L2BookSnapshot[] = [];
    const unsub1 = repo.subscribeL2Book("ETH", (b) => got1.push(b));
    const unsub2 = repo.subscribeL2Book("ETH", (b) => got2.push(b));
    await Promise.resolve(); // 让 transport 的 open().then 落定（sub 就位）

    // 双订阅者 → 仅一份底层 SDK 订阅（refcount 复用）
    expect(fake.opened.filter((k) => k === "l2Book:ETH")).toHaveLength(1);
    expect(transport.activeChannelCount()).toBe(1);

    fake.push("l2Book", { coin: "ETH" }, l2Frame("ETH", "3000", "1"));
    expect(got1).toHaveLength(1); // fan-out：两个 handler 都收到
    expect(got2).toHaveLength(1);

    // 退订一个：底层订阅保持，剩余订阅者继续收帧
    unsub1();
    fake.push("l2Book", { coin: "ETH" }, l2Frame("ETH", "3001", "1"));
    expect(got1).toHaveLength(1);
    expect(got2).toHaveLength(2);
    expect(fake.closed).toHaveLength(0);

    // 末个退订：底层订阅关闭、channel 清空
    unsub2();
    expect(fake.closed).toEqual(["l2Book:ETH"]);
    expect(transport.activeChannelCount()).toBe(0);

    // 重订阅（断线后 re-open 的等价路径）：开第二份底层订阅，帧续灌无陈数据
    const got3: L2BookSnapshot[] = [];
    const unsub3 = repo.subscribeL2Book("ETH", (b) => got3.push(b));
    // 最后释放的 async unsubscribe 必须先完成；transport 随后才为新 consumer reopen。
    await vi.waitFor(() => {
      expect(fake.opened.filter((k) => k === "l2Book:ETH")).toHaveLength(2);
    });
    fake.push("l2Book", { coin: "ETH" }, l2Frame("ETH", "3002", "2"));
    expect(got3).toHaveLength(1);
    expect(got3[0]!.bids[0]!.px).toBe("3002");

    unsub3();
  });
});
