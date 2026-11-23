import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import { FakeHlBookSource } from "../../testing/FakeHlBookSource";
import { MemoryHlBookGroupingPreferenceStore } from "../../testing/MemoryHlBookGroupingPreferenceStore";
import { HlBookGrouping } from "./HlBookGrouping";
import {
  createHlBookGroupingPreferenceKey,
  createHlOrderBook,
  hlOrderBookFreshness,
  type HlBookGroupingPreferenceStore,
  type HlBookMarketPolicy,
} from "./HlOrderBook";

interface Market {
  readonly coin: string;
  readonly maxDecimalPlaces: number;
  readonly defaultGrouping: HlBookGrouping;
  readonly candidates?: ReadonlyArray<HlBookGrouping>;
}

interface Snapshot {
  readonly coin: string;
  readonly bids: ReadonlyArray<{ readonly px: string }>;
}

const ETH: Market = {
  coin: "ETH",
  maxDecimalPlaces: 2,
  defaultGrouping: HlBookGrouping.full(),
};

const policy: HlBookMarketPolicy<Market, Snapshot> = {
  describe: (market) => ({
    identity: { network: "mainnet", rawCoin: market.coin },
    maxDecimalPlaces: market.maxDecimalPlaces,
    defaultGrouping: market.defaultGrouping,
    ...(market.candidates === undefined ? {} : { candidates: market.candidates }),
  }),
  bestBid: (snapshot) => {
    const px = snapshot.bids[0]?.px;
    return px === undefined ? undefined : new BigNumber(px);
  },
};

class Deferred<T> {
  readonly promise: Promise<T>;
  private resolvePromise!: (value: T) => void;
  private rejectPromise!: (error: unknown) => void;

  constructor() {
    this.promise = new Promise<T>((resolve, reject) => {
      this.resolvePromise = resolve;
      this.rejectPromise = reject;
    });
  }

  resolve(value: T): void {
    this.resolvePromise(value);
  }

  reject(error: unknown): void {
    this.rejectPromise(error);
  }
}

class ControlledStore implements HlBookGroupingPreferenceStore {
  readonly load = new Deferred<string | null>();
  readonly saveCalls: Array<{ readonly key: string; readonly id: string }> = [];
  readonly saveDeferreds: Array<Deferred<void>> = [];

  loadGrouping(): Promise<string | null> {
    return this.load.promise;
  }

  saveGrouping(key: string, id: string): Promise<void> {
    this.saveCalls.push({ key, id });
    const deferred = new Deferred<void>();
    this.saveDeferreds.push(deferred);
    return deferred.promise;
  }
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("HlOrderBook Interface", () => {
  it("fallback首full原子切换真实id/options，保留偏好，retry首s恢复用户原分组", async () => {
    const source = new FakeHlBookSource<Snapshot>();
    const saveGrouping = vi.fn(() => Promise.resolve());
    const book = createHlOrderBook({
      policy,
      source,
      preferences: { loadGrouping: () => Promise.resolve("sig:3"), saveGrouping },
    });
    book.setMarket(ETH);
    await flush();
    source.emit(0, { coin: "ETH", bids: [{ px: "1880" }] });
    source.retained[0]?.observer.status?.({ feed: "connecting" });
    expect(book.getState()).toMatchObject({ feed: "connecting", selectedOptionId: "sig:3" });
    source.retained[0]?.observer.next(
      { coin: "ETH", bids: [{ px: "1881.01" }] },
      { mode: "fallback", actualGrouping: HlBookGrouping.full() },
    );
    expect(book.getState()).toMatchObject({
      feed: "live",
      selectedOptionId: "full",
      pendingOptionId: undefined,
      options: [{ id: "full" }],
      snapshot: { bids: [{ px: "1881.01" }] },
    });
    expect(book.getState().options).toHaveLength(1);
    book.getState().select("full");
    book.getState().retry();
    expect(source.retained[1]?.request).toMatchObject({
      grouping: HlBookGrouping.significant(3),
      retryIncremental: true,
    });
    expect(book.getState()).toMatchObject({
      feed: "connecting",
      selectedOptionId: "full",
      options: [{ id: "full" }],
    });
    source.retained[1]?.observer.next(
      { coin: "ETH", bids: [{ px: "1880" }] },
      { mode: "incremental", actualGrouping: HlBookGrouping.significant(3) },
    );
    expect(book.getState()).toMatchObject({ feed: "live", selectedOptionId: "sig:3" });
    expect(book.getState().options.map(({ id }) => id)).not.toContain("full");
    await flush();
    expect(saveGrouping).not.toHaveBeenCalled();
    book.dispose();
  });

  it("hydrates before subscribing and exposes no guessed state before a valid best bid", async () => {
    const source = new FakeHlBookSource<Snapshot>();
    const preferences = new ControlledStore();
    const book = createHlOrderBook({ policy, source, preferences });

    book.setMarket(ETH);
    expect(book.getState()).toMatchObject({
      status: "empty",
      snapshot: undefined,
      options: [],
      selectedOptionId: undefined,
    });
    expect(source.retained).toHaveLength(0);

    preferences.load.resolve(null);
    await flush();
    expect(source.retained.map(({ request }) => request.grouping.id)).toEqual(["full"]);
    expect(book.getState().status).toBe("empty");

    source.emit(0, { coin: "ETH", bids: [{ px: "not-a-price" }] });
    expect(book.getState().status).toBe("empty");
    source.emit(0, { coin: "ETH", bids: [{ px: "1881" }] });
    expect(book.getState()).toMatchObject({
      status: "present",
      selectedOptionId: "sig:5:m:1",
      activeStep: new BigNumber("0.1"),
      options: [
        { id: "sig:5:m:1", label: "0.1" },
        { id: "sig:5:m:2", label: "0.2" },
        { id: "sig:5:m:5", label: "0.5" },
        { id: "sig:4", label: "1" },
        { id: "sig:3", label: "10" },
        { id: "sig:2", label: "100" },
      ],
    });
  });

  it("restores a descriptor directly and canonicalizes only a genuinely obsolete grouping", async () => {
    const source = new FakeHlBookSource<Snapshot>();
    const preferences: HlBookGroupingPreferenceStore = {
      loadGrouping: () => Promise.resolve("sig:4"),
      saveGrouping: () => Promise.resolve(),
    };
    const market: Market = {
      ...ETH,
      candidates: [HlBookGrouping.significant(5, 1), HlBookGrouping.significant(3)],
    };
    const book = createHlOrderBook({ policy, source, preferences });

    book.setMarket(market);
    await flush();
    expect(source.retained[0]?.request.grouping.id).toBe("sig:4");
    source.emit(0, { coin: "ETH", bids: [{ px: "1881" }] });
    expect(book.getState()).toMatchObject({
      status: "empty",
      snapshot: undefined,
      selectedOptionId: "sig:5:m:1",
      pendingOptionId: "sig:5:m:1",
    });
    expect(source.lifecycle).toEqual(["retain:sig:4", "retain:sig:5:m:1", "release:sig:4"]);

    source.emit(0, { coin: "ETH", bids: [{ px: "1881" }] });
    expect(book.getState().status).toBe("empty");
    source.emit(1, { coin: "ETH", bids: [{ px: "1881" }] });
    expect(book.getState()).toMatchObject({ status: "present", selectedOptionId: "sig:5:m:1" });
  });

  it("commits selection atomically, ignores stale generations and serializes rapid writes", async () => {
    const source = new FakeHlBookSource<Snapshot>();
    const preferences = new ControlledStore();
    preferences.load.resolve(null);
    const book = createHlOrderBook({ policy, source, preferences });
    book.setMarket(ETH);
    await flush();
    source.emit(0, { coin: "ETH", bids: [{ px: "1881" }] });

    book.getState().select("sig:5:m:2");
    expect(book.getState()).toMatchObject({
      selectedOptionId: "sig:5:m:2",
      pendingOptionId: "sig:5:m:2",
    });
    expect(source.lifecycle.slice(-2)).toEqual(["retain:sig:5:m:2", "release:full"]);

    book.getState().select("sig:5:m:5");
    source.emit(1, { coin: "ETH", bids: [{ px: "1881" }] });
    expect(book.getState().pendingOptionId).toBe("sig:5:m:5");
    source.emit(2, { coin: "ETH", bids: [{ px: "1881" }] });
    expect(book.getState()).toMatchObject({
      status: "present",
      selectedOptionId: "sig:5:m:5",
      pendingOptionId: undefined,
    });

    await flush();
    expect(preferences.saveCalls.map(({ id }) => id)).toEqual(["sig:5:m:2"]);
    preferences.saveDeferreds[0]?.resolve();
    await flush();
    expect(preferences.saveCalls.map(({ id }) => id)).toEqual(["sig:5:m:2", "sig:5:m:5"]);
    preferences.saveDeferreds[1]?.resolve();
  });

  it("degrades failed persistence to session preference across market re-entry", async () => {
    const source = new FakeHlBookSource<Snapshot>();
    const preferences: HlBookGroupingPreferenceStore = {
      loadGrouping: () => Promise.resolve(null),
      saveGrouping: () => Promise.reject(new Error("storage unavailable")),
    };
    const book = createHlOrderBook({ policy, source, preferences });
    book.setMarket(ETH);
    await flush();
    source.emit(0, { coin: "ETH", bids: [{ px: "1881" }] });
    book.getState().select("sig:4");
    await flush();

    book.setMarket(null);
    book.setMarket(ETH);
    await flush();
    expect(source.retained.at(-1)?.request.grouping.id).toBe("sig:4");
  });

  it("retain 同步抛错也只降 feed，不牵连已有快照", async () => {
    const source = new FakeHlBookSource<Snapshot>();
    const preferences: HlBookGroupingPreferenceStore = {
      loadGrouping: () => Promise.resolve(null),
      saveGrouping: () => Promise.resolve(),
    };
    const book = createHlOrderBook({ policy, source, preferences });
    book.setMarket(ETH);
    await flush();
    source.emit(0, { coin: "ETH", bids: [{ px: "1881" }] });

    source.throwNext = new Error("open failed");
    book.getState().select("sig:4");
    expect(book.getState()).toMatchObject({
      status: "present",
      feed: "failed",
      snapshot: { coin: "ETH" },
      pendingOptionId: "sig:4",
    });

    book.getState().retry();
    expect(book.getState()).toMatchObject({ status: "present", feed: "connecting" });
    source.emit(1, { coin: "ETH", bids: [{ px: "1881" }] });
    expect(book.getState()).toMatchObject({
      status: "present",
      feed: "live",
      selectedOptionId: "sig:4",
      pendingOptionId: undefined,
    });

    source.fail(1, new Error("socket failed"));
    expect(book.getState()).toMatchObject({ status: "present", feed: "failed" });
    book.getState().retry();
    source.emit(2, { coin: "ETH", bids: [{ px: "1881" }] });
    expect(book.getState()).toMatchObject({ status: "present", selectedOptionId: "sig:4" });
  });

  it("rejects opaque IDs that are not current observable options", async () => {
    const source = new FakeHlBookSource<Snapshot>();
    const preferences = new MemoryHlBookGroupingPreferenceStore();
    const book = createHlOrderBook({ policy, source, preferences });
    book.setMarket(ETH);
    await flush();
    source.emit(0, { coin: "ETH", bids: [{ px: "1881" }] });

    expect(() => book.getState().select("0.1")).toThrow(/option/);
  });

  it("discards malformed preferences and scopes storage identity by network and raw coin", async () => {
    const source = new FakeHlBookSource<Snapshot>();
    const ethKey = createHlBookGroupingPreferenceKey({ network: "mainnet", rawCoin: "ETH" });
    const preferences = new MemoryHlBookGroupingPreferenceStore({ [ethKey]: "0.1" });
    const book = createHlOrderBook({ policy, source, preferences });

    expect(ethKey).not.toBe(
      createHlBookGroupingPreferenceKey({ network: "testnet", rawCoin: "ETH" }),
    );
    expect(ethKey).not.toBe(
      createHlBookGroupingPreferenceKey({ network: "mainnet", rawCoin: "BTC" }),
    );
    book.setMarket(ETH);
    await flush();
    expect(source.retained[0]?.request.grouping.id).toBe("full");
  });

  it("updates labels at price-magnitude boundaries without changing the active descriptor", async () => {
    const source = new FakeHlBookSource<Snapshot>();
    const book = createHlOrderBook({
      policy,
      source,
      preferences: new MemoryHlBookGroupingPreferenceStore(),
    });
    book.setMarket(ETH);
    await flush();
    source.emit(0, { coin: "ETH", bids: [{ px: "9999" }] });
    expect(book.getState().options.map(({ label }) => label)).toEqual([
      "0.1",
      "0.2",
      "0.5",
      "1",
      "10",
      "100",
    ]);

    source.emit(0, { coin: "ETH", bids: [{ px: "10000" }] });
    expect(book.getState().options.map(({ label }) => label)).toEqual([
      "1",
      "2",
      "5",
      "10",
      "100",
      "1,000",
    ]);
    expect(source.retained).toHaveLength(1);
  });

  it("保留最后一份快照直到 market identity 变化", async () => {
    const source = new FakeHlBookSource<Snapshot>();
    const book = createHlOrderBook({
      policy,
      source,
      preferences: new MemoryHlBookGroupingPreferenceStore(),
    });

    book.setMarket(ETH);
    await flush();
    source.emit(0, { coin: "ETH", bids: [{ px: "1881" }] });
    expect(book.getState()).toMatchObject({ status: "present", feed: "live" });

    // 页面离开：退订，但盘口内容留着，回来才不用重新转圈。
    book.setMarket(null);
    expect(source.retained[0]?.released).toBe(true);
    expect(book.getState()).toMatchObject({
      status: "present",
      feed: "idle",
      snapshot: { coin: "ETH" },
      selectedOptionId: "sig:5:m:1",
    });
    expect(book.getState().options).not.toHaveLength(0);

    // 回来：同一 identity 直接重订阅，快照不清、不经 hydration。
    book.setMarket(ETH);
    expect(book.getState()).toMatchObject({ status: "present", feed: "connecting" });
    expect(source.retained).toHaveLength(2);
    // 重订阅用的是原 descriptor，不经 hydration 重新读一遍偏好。
    expect(source.retained[1]?.request.grouping.id).toBe("full");
    source.emit(1, { coin: "ETH", bids: [{ px: "1882" }] });
    expect(book.getState()).toMatchObject({ status: "present", feed: "live", stale: false });

    // 换 market：这才是唯一允许回到 empty 的路径。
    book.setMarket({ ...ETH, coin: "BTC" });
    expect(book.getState()).toMatchObject({ status: "empty", snapshot: undefined, options: [] });
  });

  it("断线与重试期间保留已有盘口，只有一帧未得时才是空态", async () => {
    const source = new FakeHlBookSource<Snapshot>();
    const book = createHlOrderBook({
      policy,
      source,
      preferences: new MemoryHlBookGroupingPreferenceStore(),
    });
    book.setMarket(ETH);
    await flush();
    source.emit(0, { coin: "ETH", bids: [{ px: "1881" }] });

    source.fail(0, new Error("socket failed"));
    expect(book.getState()).toMatchObject({
      status: "present",
      feed: "failed",
      snapshot: { coin: "ETH" },
    });

    book.getState().retry();
    expect(book.getState()).toMatchObject({ status: "present", feed: "connecting" });
    source.emit(1, { coin: "ETH", bids: [{ px: "1882" }] });
    expect(book.getState()).toMatchObject({ status: "present", feed: "live" });
  });

  it("一帧都没拿到时的失败是空态，可重试", async () => {
    const source = new FakeHlBookSource<Snapshot>();
    const book = createHlOrderBook({
      policy,
      source,
      preferences: new MemoryHlBookGroupingPreferenceStore(),
    });
    book.setMarket(ETH);
    await flush();

    source.fail(0, new Error("socket failed"));
    expect(book.getState()).toMatchObject({ status: "empty", feed: "failed" });

    book.getState().retry();
    source.emit(1, { coin: "ETH", bids: [{ px: "1881" }] });
    expect(book.getState()).toMatchObject({ status: "present", feed: "live" });
  });

  it("切换档位时保留旧快照并暴露在途档位，首帧到达才落定", async () => {
    const source = new FakeHlBookSource<Snapshot>();
    const book = createHlOrderBook({
      policy,
      source,
      preferences: new MemoryHlBookGroupingPreferenceStore(),
    });
    book.setMarket(ETH);
    await flush();
    source.emit(0, { coin: "ETH", bids: [{ px: "1881" }] });
    expect(book.getState().pendingOptionId).toBeUndefined();

    book.getState().select("sig:5:m:2");
    // 快照留着（属于旧档位），由 pendingOptionId 告诉壳「别拿它当新档位渲染」。
    expect(book.getState()).toMatchObject({
      status: "present",
      snapshot: { coin: "ETH" },
      selectedOptionId: "sig:5:m:2",
      pendingOptionId: "sig:5:m:2",
    });

    source.emit(1, { coin: "ETH", bids: [{ px: "1881" }] });
    expect(book.getState()).toMatchObject({
      status: "present",
      selectedOptionId: "sig:5:m:2",
      pendingOptionId: undefined,
    });
  });

  it("离开 live 超过宽限期才标 stale，新帧到达即清除", async () => {
    const source = new FakeHlBookSource<Snapshot>();
    const book = createHlOrderBook({
      policy,
      source,
      preferences: new MemoryHlBookGroupingPreferenceStore(),
      staleAfterMs: 0,
    });
    book.setMarket(ETH);
    await flush();
    source.emit(0, { coin: "ETH", bids: [{ px: "1881" }] });
    expect(book.getState().stale).toBe(false);

    book.setMarket(null);
    expect(book.getState().stale).toBe(false);
    await flush();
    expect(book.getState()).toMatchObject({
      status: "present",
      feed: "idle",
      stale: true,
      freshness: "stale",
    });

    book.setMarket(ETH);
    expect(book.getState().stale).toBe(true);
    source.emit(1, { coin: "ETH", bids: [{ px: "1882" }] });
    expect(book.getState()).toMatchObject({ feed: "live", stale: false, freshness: "fresh" });
  });

  it("对外新鲜度映射成 FeedFreshness：宽限期内 fresh，超宽限期断流 lost、其余 stale（SIG-50 R8）", () => {
    expect(hlOrderBookFreshness("live", false)).toBe("fresh");
    expect(hlOrderBookFreshness("connecting", false)).toBe("fresh");
    expect(hlOrderBookFreshness("failed", false)).toBe("fresh");
    expect(hlOrderBookFreshness("connecting", true)).toBe("stale");
    expect(hlOrderBookFreshness("idle", true)).toBe("stale");
    expect(hlOrderBookFreshness("failed", true)).toBe("lost");
  });

  it("ignores late hydration and frames from a superseded market generation", async () => {
    const source = new FakeHlBookSource<Snapshot>();
    const ethLoad = new Deferred<string | null>();
    const btcLoad = new Deferred<string | null>();
    const loads = [ethLoad, btcLoad];
    const preferences: HlBookGroupingPreferenceStore = {
      loadGrouping: () => loads.shift()?.promise ?? Promise.resolve(null),
      saveGrouping: () => Promise.resolve(),
    };
    const book = createHlOrderBook({ policy, source, preferences });
    const btc: Market = { ...ETH, coin: "BTC" };

    book.setMarket(ETH);
    book.setMarket(btc);
    ethLoad.resolve(null);
    await flush();
    expect(source.retained).toHaveLength(0);
    btcLoad.resolve(null);
    await flush();
    expect(source.retained[0]?.request.rawCoin).toBe("BTC");

    source.emit(0, { coin: "BTC", bids: [{ px: "63000" }] });
    expect(book.getState().status).toBe("present");
    book.setMarket(null);
    source.emit(0, { coin: "BTC", bids: [{ px: "64000" }] });
    expect(book.getState()).toMatchObject({
      status: "present",
      feed: "idle",
      snapshot: { bids: [{ px: "63000" }] },
    });
  });
});
