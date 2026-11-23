// @vitest-environment jsdom
/**
 * useMarkPrice（行情层细选择器）：
 * 1. 只订 markPx 标量——funding/OI 等其他 ctx 字段变化不触发重渲（持仓行隔离的关键）
 * 2. coin=undefined 不订阅（平仓弹窗未打开场景）
 * 3. useAssetCtx 整份 ctx 正常返回 + 一帧多推坍缩
 * 4. 三个读口只认本次订阅推来的 ctx：feed 退订后保留的陈值（Portfolio 展示专用）不漏给签名宿主
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACTIVE_MARKET_DATA_DEMAND,
  DATA_ONLY_MARKET_DATA_DEMAND,
  IDLE_MARKET_DATA_DEMAND,
  type CoinFeed,
} from "@sigla/shared-kernel";

import type { AssetCtx } from "../../../domain/entities/AssetCtx";
import type { PerpsSubscriptionRepository } from "../../../infrastructure/PerpsSubscriptionRepository";
import {
  createAssetCtxFeed,
  type AssetCtxState,
} from "../../../infrastructure/realtime/marketDataFeeds";
import { useAssetCtx, useMarkPrice, useReadMarkSnapshot } from "./useAssetCtx";

const callbacks = new Map<string, (ctx: AssetCtx) => void>();
let feed: CoinFeed<AssetCtxState>;

vi.mock("../../providers/perpsRuntimeSlot", () => ({
  usePerpsRuntime: () => ({ assetCtx: feed }),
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
  const fakeSub = {
    subscribeAssetCtx: (coin: string, cb: (ctx: AssetCtx) => void) => {
      callbacks.set(coin, cb);
      return () => callbacks.delete(coin);
    },
  } as unknown as PerpsSubscriptionRepository;
  feed = createAssetCtxFeed(fakeSub);
});

afterEach(() => {
  vi.unstubAllGlobals();
  frameCb = null;
  callbacks.clear();
});

function ctx(markPx: string, funding = "0.0001"): AssetCtx {
  return { markPx, funding } as AssetCtx;
}

function pushAndFlush(coin: string, c: AssetCtx): void {
  act(() => {
    callbacks.get(coin)?.(c);
    const cb = frameCb;
    frameCb = null;
    cb?.(0);
  });
}

describe("useMarkPrice", () => {
  it("只订 markPx：funding 变化而 markPx 不变时不重渲", () => {
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useMarkPrice("ETH", ACTIVE_MARKET_DATA_DEMAND);
    });

    pushAndFlush("ETH", ctx("3000", "0.0001"));
    expect(result.current).toBe("3000");
    const baseline = renders;

    // 只有 funding 变化 → selector 输出不变 → 不重渲
    pushAndFlush("ETH", ctx("3000", "0.0002"));
    expect(renders).toBe(baseline);

    // markPx 变化 → 重渲
    pushAndFlush("ETH", ctx("3001", "0.0002"));
    expect(result.current).toBe("3001");
    expect(renders).toBe(baseline + 1);
  });

  it("coin=undefined 时不订阅 WS，恒为 undefined", () => {
    const { result } = renderHook(() => useMarkPrice(undefined, ACTIVE_MARKET_DATA_DEMAND));
    expect(result.current).toBeUndefined();
    expect(callbacks.size).toBe(0); // 未发生任何订阅
  });

  it('coin=空串（壳的 `market?.coin ?? ""`）同样不订阅 WS', () => {
    const { result } = renderHook(() => useMarkPrice("", ACTIVE_MARKET_DATA_DEMAND));
    expect(result.current).toBeUndefined();
    expect(callbacks.size).toBe(0); // HL 会拒 {"type":"activeAssetCtx","coin":""}
  });

  it("卸载后末个订阅者退订 WS", () => {
    const { unmount } = renderHook(() => useMarkPrice("ETH", ACTIVE_MARKET_DATA_DEMAND));
    expect(callbacks.has("ETH")).toBe(true);
    unmount();
    expect(callbacks.has("ETH")).toBe(false);
  });
});

describe("useAssetCtx", () => {
  it("返回整份 ctx；一帧多推坍缩为一次（latest-wins）", () => {
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useAssetCtx("ETH", ACTIVE_MARKET_DATA_DEMAND);
    });
    const baseline = renders;

    act(() => {
      callbacks.get("ETH")?.(ctx("1"));
      callbacks.get("ETH")?.(ctx("2"));
      callbacks.get("ETH")?.(ctx("3"));
      const cb = frameCb;
      frameCb = null;
      cb?.(0);
    });

    expect(result.current?.markPx).toBe("3");
    expect(renders).toBe(baseline + 1);
  });

  it("sheet 遮挡（只要数据）不退订、不重渲，恢复展示即见遮挡期间的最新值；失焦才退订", () => {
    const { result, rerender } = renderHook(({ demand }) => useAssetCtx("ETH", demand), {
      initialProps: { demand: ACTIVE_MARKET_DATA_DEMAND },
    });
    pushAndFlush("ETH", ctx("1"));
    expect(result.current?.markPx).toBe("1");

    rerender({ demand: DATA_ONLY_MARKET_DATA_DEMAND });
    expect(callbacks.has("ETH")).toBe(true);
    pushAndFlush("ETH", ctx("2"));
    expect(result.current?.markPx).toBe("1");

    rerender({ demand: ACTIVE_MARKET_DATA_DEMAND });
    expect(result.current?.markPx).toBe("2");

    rerender({ demand: IDLE_MARKET_DATA_DEMAND });
    expect(callbacks.has("ETH")).toBe(false);
  });
});

describe("退订后 feed 保留的陈 ctx（ADR-0153）", () => {
  it("useAssetCtx / useMarkPrice 重订后首帧前为 undefined，首帧到了才接上", () => {
    const first = renderHook(() => useMarkPrice("ETH", ACTIVE_MARKET_DATA_DEMAND));
    pushAndFlush("ETH", ctx("3000"));
    expect(first.result.current).toBe("3000");
    first.unmount();
    expect(feed.storeFor("ETH").getState().ctx?.markPx).toBe("3000");

    const mark = renderHook(() => useMarkPrice("ETH", ACTIVE_MARKET_DATA_DEMAND));
    const whole = renderHook(() => useAssetCtx("ETH", ACTIVE_MARKET_DATA_DEMAND));
    expect(mark.result.current).toBeUndefined();
    expect(whole.result.current).toBeUndefined();

    pushAndFlush("ETH", ctx("3100"));
    expect(mark.result.current).toBe("3100");
    expect(whole.result.current?.markPx).toBe("3100");
  });

  it("useReadMarkSnapshot：活订阅读到 mark；退订后锚价回退空串", () => {
    const { unmount } = renderHook(() => useMarkPrice("ETH", ACTIVE_MARKET_DATA_DEMAND));
    const { result: read } = renderHook(() => useReadMarkSnapshot());
    pushAndFlush("ETH", ctx("3000"));
    expect(read.current("ETH")).toBe("3000");

    unmount();

    expect(feed.storeFor("ETH").getState().ctx?.markPx).toBe("3000");
    expect(read.current("ETH")).toBe("");
  });
});
