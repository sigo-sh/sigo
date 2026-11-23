import type { InfoClient } from "@nktkas/hyperliquid";
import { describe, expect, it, vi } from "vitest";

import { asAddress, HyperliquidTransport } from "@sigla/shared-kernel";
import {
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { tradeCapacityKey } from "../../infrastructure/realtime/tradeCapacityFeed";
import { createPerpsRuntime } from "./perpsRuntime";

describe("createPerpsRuntime", () => {
  it("所有 Perps realtime channel 都使用壳注入的共享 transport", () => {
    const subscriptionClient = new FakeSubscriptionClient();
    const transport = new HyperliquidTransport();
    const shared = vi.spyOn(transport, "shared");

    const runtime = createPerpsRuntime({
      infoClient: {} as InfoClient,
      ...subscriptionClient.realtime(transport),
      network: "mainnet",
      orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
      isOnline: () => true,
    });

    runtime.sub.subscribeAllMids(vi.fn());

    expect(shared).toHaveBeenCalledTimes(1);
  });

  it("同壳相同 channel 的多个 Perps consumer 共享一份底层订阅", async () => {
    const subscriptionClient = new FakeSubscriptionClient();
    const runtime = createPerpsRuntime({
      infoClient: {} as InfoClient,
      ...subscriptionClient.realtime(),
      network: "mainnet",
      orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
      isOnline: () => true,
    });

    const releaseFirst = runtime.sub.subscribeAllMids(vi.fn());
    const releaseSecond = runtime.sub.subscribeAllMids(vi.fn());
    await Promise.resolve();

    expect(subscriptionClient.opened).toEqual(["allMids"]);
    releaseFirst();
    expect(subscriptionClient.closed).toEqual([]);
    releaseSecond();
    expect(subscriptionClient.closed).toEqual(["allMids"]);
  });
});

// SIGLA-1224：主 DEX 的 allMids 推送结构性不含 builder-deployed（HIP-3）dex 的币种，
// Positions 页的平仓/反手弹窗要单独订该 dex 的 allMids 才能拿到真实盘口 mid。
describe("createPerpsRuntime 的 dexMids（HIP-3 专属 allMids）", () => {
  it("dexMids(dex) 底层按 `allMids:<dex>` 单独开一条订阅，不跟主 DEX 混用同一 channel key", async () => {
    const subscriptionClient = new FakeSubscriptionClient();
    const runtime = createPerpsRuntime({
      infoClient: {} as InfoClient,
      ...subscriptionClient.realtime(),
      network: "mainnet",
      orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
      isOnline: () => true,
    });

    runtime.mids.retain();
    runtime.dexMids("xyz").retain();
    await Promise.resolve();

    expect(subscriptionClient.opened).toEqual(["allMids", "allMids:xyz"]);
  });

  it("同一 dex 名字多次 dexMids(dex) 调用返回同一个 feed 实例（引用稳定，不重复开订阅）", async () => {
    const subscriptionClient = new FakeSubscriptionClient();
    const runtime = createPerpsRuntime({
      infoClient: {} as InfoClient,
      ...subscriptionClient.realtime(),
      network: "mainnet",
      orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
      isOnline: () => true,
    });

    const feedA = runtime.dexMids("xyz");
    const feedB = runtime.dexMids("xyz");
    expect(feedA).toBe(feedB);

    const releaseFirst = feedA.retain();
    const releaseSecond = feedB.retain();
    await Promise.resolve();

    expect(subscriptionClient.opened).toEqual(["allMids:xyz"]);
    releaseFirst();
    expect(subscriptionClient.closed).toEqual([]);
    releaseSecond();
    expect(subscriptionClient.closed).toEqual(["allMids:xyz"]);
  });

  it("不同 dex 各自一条独立订阅，互不干扰退订时机", async () => {
    const subscriptionClient = new FakeSubscriptionClient();
    const runtime = createPerpsRuntime({
      infoClient: {} as InfoClient,
      ...subscriptionClient.realtime(),
      network: "mainnet",
      orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
      isOnline: () => true,
    });

    const releaseXyz = runtime.dexMids("xyz").retain();
    const releaseAbc = runtime.dexMids("abc").retain();
    await Promise.resolve();

    expect(subscriptionClient.opened).toEqual(["allMids:xyz", "allMids:abc"]);
    releaseXyz();
    expect(subscriptionClient.closed).toEqual(["allMids:xyz"]);
    releaseAbc();
    expect(subscriptionClient.closed).toEqual(["allMids:xyz", "allMids:abc"]);
  });
});

describe("createPerpsRuntime 的公共行情宽限期", () => {
  /** 底层退订经 transport 的 subscription promise，落在微任务之后；20ms 足够且远短于宽限期。 */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

  const createRuntime = (subscriptionClient: FakeSubscriptionClient, graceMs?: number) =>
    createPerpsRuntime({
      infoClient: {} as InfoClient,
      ...subscriptionClient.realtime(),
      network: "mainnet",
      orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
      isOnline: () => true,
      publicFeedGraceMs: graceMs,
    });

  it("公共行情零引用后仍在宽限期内挂着，closeIdle 才结清", async () => {
    const sdk = new FakeSubscriptionClient();
    const runtime = createRuntime(sdk, 10_000);

    runtime.assetCtx.retain("BTC")();
    await settle();
    expect(sdk.activeKeys()).toEqual(["activeAssetCtx:BTC"]);

    runtime.assetCtx.closeIdle();
    await vi.waitFor(() => expect(sdk.activeKeys()).toEqual([]));
  });

  // 账户维度 feed（entry key 含地址）不吃宽限期：注销/切账户后不该替旧身份挂着订阅。
  it("tradeCapacity 不吃宽限期，零引用即退订", async () => {
    const sdk = new FakeSubscriptionClient();
    const runtime = createRuntime(sdk, 10_000);
    const key = tradeCapacityKey(asAddress("0x1111111111111111111111111111111111111111"), "BTC");

    runtime.tradeCapacity.retain(key)();
    await settle();

    expect(sdk.activeKeys()).toEqual([]);
  });

  it("默认不给宽限期：零引用即退订（既有不变量不变）", async () => {
    const sdk = new FakeSubscriptionClient();
    const runtime = createRuntime(sdk);

    runtime.assetCtx.retain("BTC")();
    await settle();

    expect(sdk.activeKeys()).toEqual([]);
  });
});
