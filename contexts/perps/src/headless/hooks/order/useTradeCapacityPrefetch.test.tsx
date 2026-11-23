// @vitest-environment jsdom
// 权威帧预取门：把「等 activeAssetData 首帧」从面弹出之后挪到弹出之前。
// 四条不变量——热的零等待、冷的等首帧、超时必放行（永不吊死）、等待结束后留交接宽限再退订。
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";

import { TradeCapacity } from "../../../domain/entities/TradeCapacity";
import type { PerpsSubscriptionRepository } from "../../../infrastructure/PerpsSubscriptionRepository";
import {
  createTradeCapacityFeed,
  tradeCapacityKey,
  type TradeCapacityState,
} from "../../../infrastructure/realtime/tradeCapacityFeed";
import { usePerpsRuntime } from "../../providers/perpsRuntimeSlot";
import { useTradeCapacityPrefetch } from "./useTradeCapacityPrefetch";

vi.mock("../../providers/perpsRuntimeSlot", () => ({ usePerpsRuntime: vi.fn() }));

const ADDR = "0x1111111111111111111111111111111111111111" as Address;

function capacity(): TradeCapacity {
  return new TradeCapacity({
    coin: "ETH",
    availableToTrade: ["100", "100"],
    maxTradeSzs: ["1", "1"],
    markPx: "2500",
    tradingMode: { leverage: 20, marginMode: "cross" },
  });
}

/** 假 feed：只实现预取门用到的三件事——读已收帧、订变更、retain/release 计数。 */
function createFeed(initial?: TradeCapacity) {
  const listeners = new Set<(state: TradeCapacityState) => void>();
  let state: TradeCapacityState = { capacity: initial };
  const release = vi.fn();
  const retain = vi.fn(() => release);
  return {
    retain,
    release,
    keys: [] as string[],
    receivedFor(key: string) {
      this.keys.push(key);
      return {
        getState: () => state,
        subscribe: (listener: (state: TradeCapacityState) => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      };
    },
    push(next: TradeCapacity) {
      state = { capacity: next };
      listeners.forEach((listener) => listener(state));
    },
  };
}

function mountPrefetch(feed: ReturnType<typeof createFeed>) {
  vi.mocked(usePerpsRuntime).mockReturnValue({
    tradeCapacity: feed,
  } as unknown as ReturnType<typeof usePerpsRuntime>);
  return renderHook(() => useTradeCapacityPrefetch()).result;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("useTradeCapacityPrefetch", () => {
  it("订阅已经热：同步放行，不再多 retain 一次", async () => {
    const feed = createFeed(capacity());
    const result = mountPrefetch(feed);

    await expect(result.current(ADDR, "ETH")).resolves.toBeUndefined();
    expect(feed.retain).not.toHaveBeenCalled();
  });

  it("订阅是冷的：自己 retain 并等到首帧才放行", async () => {
    const feed = createFeed();
    const result = mountPrefetch(feed);

    const pending = result.current(ADDR, "ETH");
    let settled = false;
    void pending.then(() => (settled = true));

    expect(feed.retain).toHaveBeenCalledTimes(1);
    await act(async () => undefined);
    expect(settled).toBe(false);

    await act(async () => {
      feed.push(capacity());
    });
    await expect(pending).resolves.toBeUndefined();
  });

  it("首帧迟迟不到：到超时就放行，绝不吊死调用方", async () => {
    const feed = createFeed();
    const result = mountPrefetch(feed);

    const pending = result.current(ADDR, "ETH", 800);
    await act(async () => {
      vi.advanceTimersByTime(800);
    });

    await expect(pending).resolves.toBeUndefined();
  });

  it("未登录 / coin 未就位：没有可预取的东西，立即放行且不起订阅", async () => {
    const feed = createFeed();
    const result = mountPrefetch(feed);

    await expect(result.current(undefined, "ETH")).resolves.toBeUndefined();
    await expect(result.current(ADDR, undefined)).resolves.toBeUndefined();
    expect(feed.retain).not.toHaveBeenCalled();
  });

  it("放行后留交接宽限才退订：接手的面来得及自己 retain，刚取到的帧不被擦掉", async () => {
    const feed = createFeed();
    const result = mountPrefetch(feed);

    const pending = result.current(ADDR, "ETH");
    await act(async () => {
      feed.push(capacity());
    });
    await pending;

    // tradeCapacity 是账户维度 feed（graceMs = 0，refs 归零即 teardown + 擦 state）。
    expect(feed.release).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(feed.release).toHaveBeenCalledTimes(1);
  });

  // 回归：租约 / 预取都以 display:false 持有，帧只落 `received`、不进展示层 store。
  // 旧实现查展示 store ⇒ 数据早已在手仍判冷，每次首开都等满超时（设备实测 ~815ms）。
  it("租约以 display:false 持有且帧已到：同步放行（真 feed，不读展示层 store）", async () => {
    let push: ((capacity: TradeCapacity) => void) | undefined;
    const sub = {
      subscribeTradeCapacity: (_user: Address, _coin: string, cb: (c: TradeCapacity) => void) => {
        push = cb;
        return () => undefined;
      },
    } as unknown as PerpsSubscriptionRepository;
    const feed = createTradeCapacityFeed(sub);
    feed.retain(tradeCapacityKey(ADDR, "ETH"), { display: false });
    push?.(capacity());
    const retain = vi.spyOn(feed, "retain");
    vi.mocked(usePerpsRuntime).mockReturnValue({
      tradeCapacity: feed,
    } as unknown as ReturnType<typeof usePerpsRuntime>);
    const result = renderHook(() => useTradeCapacityPrefetch()).result;

    let settled = false;
    void result.current(ADDR, "ETH").then(() => (settled = true));
    await act(async () => undefined);

    expect(settled).toBe(true);
    expect(retain).not.toHaveBeenCalled();
  });
});
