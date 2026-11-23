// @vitest-environment jsdom
/**
 * useMarketMid（行情层叶子直订）：
 * 1. 渲染隔离——订阅 coin A 的组件不因 coin B 的 mid 变化而重渲（ADR-0015 验收项）
 * 2. 切 coin 不串台——立即返回新 coin 的值（map 里有）或 undefined，绝不漏旧 coin 价格
 * 3. 一帧多推坍缩为一次重渲
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND, MidsFeed, type AllMids } from "@sigla/shared-kernel";

import { useMarketMid } from "./useMarketMid";

// 假 WS 源 + 真 MidsFeed 注入假 runtime（provider hook 经 vi.mock 替换）
let push: ((mids: AllMids) => void) | undefined;
let feed: MidsFeed;
// SIGLA-1224：按 dex 名字惰性建一份专属 MidsFeed，镜像 perpsRuntime 的 dexMids 注册表——
// 证明 useMarketMid 传 dex 时读的是该 dex 自己的 feed，不是主 DEX 的 `mids`。
let dexFeeds: Map<string, MidsFeed>;
let dexPush: Map<string, (mids: AllMids) => void>;

function dexFeedFor(dex: string): MidsFeed {
  let f = dexFeeds.get(dex);
  if (f === undefined) {
    f = new MidsFeed((cb) => {
      dexPush.set(dex, cb);
      return () => dexPush.delete(dex);
    });
    dexFeeds.set(dex, f);
  }
  return f;
}

vi.mock("../../providers/perpsRuntimeSlot", () => ({
  usePerpsRuntime: () => ({ mids: feed, dexMids: dexFeedFor }),
}));

let frameCb: FrameRequestCallback | null = null;

beforeEach(() => {
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    frameCb = cb;
    return 1;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {
    frameCb = null;
  });
  feed = new MidsFeed((cb) => {
    push = cb;
    return () => {
      push = undefined;
    };
  });
  dexFeeds = new Map();
  dexPush = new Map();
});

afterEach(() => {
  vi.unstubAllGlobals();
  frameCb = null;
  push = undefined;
});

/** 推送一批 mids 并驱动一帧。 */
function pushAndFlush(mids: AllMids): void {
  act(() => {
    push?.(mids);
    const cb = frameCb;
    frameCb = null;
    cb?.(0);
  });
}

/** 推送一批某 dex 的 mids 并驱动一帧。 */
function pushDexAndFlush(dex: string, mids: AllMids): void {
  act(() => {
    dexPush.get(dex)?.(mids);
    const cb = frameCb;
    frameCb = null;
    cb?.(0);
  });
}

describe("useMarketMid", () => {
  it("订阅 coin A 的组件不因 coin B 的 mid 变化而重渲", () => {
    let renders = 0;
    const { result } = renderHook(
      ({ coin }: { coin: string }) => {
        renders += 1;
        return useMarketMid(coin, ACTIVE_MARKET_DATA_DEMAND);
      },
      { initialProps: { coin: "ETH" } },
    );

    pushAndFlush({ ETH: "3000", BTC: "60000" });
    expect(result.current).toBe("3000");
    const rendersAfterFirst = renders;

    // 只有 BTC 变化（ETH 值不变）→ selector 输出相同 → 不重渲
    pushAndFlush({ ETH: "3000", BTC: "61000" });
    expect(renders).toBe(rendersAfterFirst);

    // ETH 变化 → 重渲
    pushAndFlush({ ETH: "3001", BTC: "61000" });
    expect(result.current).toBe("3001");
    expect(renders).toBe(rendersAfterFirst + 1);
  });

  it("切 coin 不串台：立即返回新 coin 的值，绝不漏旧 coin 价格", () => {
    const { result, rerender } = renderHook(
      ({ coin }: { coin: string }) => useMarketMid(coin, ACTIVE_MARKET_DATA_DEMAND),
      {
        initialProps: { coin: "ETH" },
      },
    );

    pushAndFlush({ ETH: "3000", BTC: "60000" });
    expect(result.current).toBe("3000");

    // 切到 BTC：map 里已有 BTC → 立即拿到 BTC 正确价格（不是旧 ETH 的 3000）
    rerender({ coin: "BTC" });
    expect(result.current).toBe("60000");

    // 切到 map 里没有的 coin → undefined（不串台）
    rerender({ coin: "SOL" });
    expect(result.current).toBeUndefined();
  });

  it("一帧内多条推送只触发一次重渲（latest-wins）", () => {
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useMarketMid("ETH", ACTIVE_MARKET_DATA_DEMAND);
    });
    const baseline = renders;

    act(() => {
      push?.({ ETH: "1" });
      push?.({ ETH: "2" });
      push?.({ ETH: "3" });
      const cb = frameCb;
      frameCb = null;
      cb?.(0);
    });

    expect(result.current).toBe("3");
    expect(renders).toBe(baseline + 1);
  });

  it("卸载后 release：末个订阅者离开即退订 WS", () => {
    const { unmount } = renderHook(() => useMarketMid("ETH", ACTIVE_MARKET_DATA_DEMAND));
    expect(push).toBeDefined();
    unmount();
    expect(push).toBeUndefined();
  });

  it("被 sheet 盖住只停发布、不撤订阅——参考价不丢", () => {
    const { result, rerender } = renderHook(
      ({ display }: { display: boolean }) => useMarketMid("ETH", { display, data: true }),
      { initialProps: { display: true } },
    );
    pushAndFlush({ ETH: "2500" });
    expect(result.current).toBe("2500");

    // sheet 打开：display 落下，data 仍在。refs 不归零，整张 map 就不会被清空。
    rerender({ display: false });
    expect(push).toBeDefined();

    rerender({ display: true });
    expect(result.current).toBe("2500");
  });

  it("被 sheet 盖满时推送只进接收层、不往展示 store 合帧", () => {
    renderHook(() => useMarketMid("ETH", { display: false, data: true }));
    act(() => {
      push?.({ ETH: "2500" });
    });
    expect(frameCb).toBeNull();
    expect(feed.received.getState().mids["ETH"]).toBe("2500");
    // 无展示消费者时视图读接收层：新挂载的展示方首帧就有值。
    expect(feed.store.getState().mids["ETH"]).toBe("2500");
  });

  it("display 翻转不退订重订 WS——唯一持有者也不让 refs 瞬间归零", () => {
    let subscribes = 0;
    feed = new MidsFeed((cb) => {
      subscribes += 1;
      push = cb;
      return () => {
        push = undefined;
      };
    });
    const { rerender } = renderHook(
      ({ display }: { display: boolean }) => useMarketMid("ETH", { display, data: true }),
      { initialProps: { display: true } },
    );
    rerender({ display: false });
    rerender({ display: true });
    rerender({ display: false });
    expect(subscribes).toBe(1);
    expect(push).toBeDefined();
  });

  it("数据需求撤掉才停订阅", () => {
    const { rerender } = renderHook(
      ({ data }: { data: boolean }) => useMarketMid("ETH", { display: data, data }),
      { initialProps: { data: true } },
    );
    expect(push).toBeDefined();
    rerender({ data: false });
    expect(push).toBeUndefined();
  });

  // SIGLA-1224：HIP-3（builder-deployed DEX）coin 的 mid 结构性不在主 DEX 的 allMids 推送里，
  // 传第三参 dex 时必须读该 dex 自己的 feed，不读主 DEX、也不臆造任何退回值。
  describe("dex 参数（HIP-3）", () => {
    it("dex 非空时读该 dex 专属 feed 的 mid，不混主 DEX 的值", () => {
      const { result } = renderHook(() =>
        useMarketMid("xyz:TSLA", ACTIVE_MARKET_DATA_DEMAND, "xyz"),
      );

      pushAndFlush({ "xyz:TSLA": "999" }); // 误推进主 DEX feed，不该被读到
      pushDexAndFlush("xyz", { "xyz:TSLA": "372.5" });

      expect(result.current).toBe("372.5");
    });

    it("该 dex 的 feed 还没推到这个 coin 时返回 undefined，不回落主 DEX 或任何其它值", () => {
      const { result } = renderHook(() =>
        useMarketMid("xyz:TSLA", ACTIVE_MARKET_DATA_DEMAND, "xyz"),
      );

      pushAndFlush({ "xyz:TSLA": "999" });
      pushDexAndFlush("xyz", { "xyz:NVDA": "180" }); // 同 dex 但没这个 coin

      expect(result.current).toBeUndefined();
    });

    it("dex 为 null/undefined 时仍走主 DEX feed（既有行为不变）", () => {
      const { result } = renderHook(() => useMarketMid("ETH", ACTIVE_MARKET_DATA_DEMAND, null));

      pushAndFlush({ ETH: "3000" });

      expect(result.current).toBe("3000");
    });

    it("卸载后释放该 dex 自己的订阅，不影响主 DEX feed", () => {
      renderHook(() => useMarketMid("ETH", ACTIVE_MARKET_DATA_DEMAND));
      const { unmount } = renderHook(() =>
        useMarketMid("xyz:TSLA", ACTIVE_MARKET_DATA_DEMAND, "xyz"),
      );
      expect(dexPush.get("xyz")).toBeDefined();
      expect(push).toBeDefined();

      unmount();

      expect(dexPush.get("xyz")).toBeUndefined();
      expect(push).toBeDefined();
    });
  });
});
