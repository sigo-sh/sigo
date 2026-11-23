// @vitest-environment jsdom
/**
 * multiverse 扩容后的默认视图闸（ADR-0107 / SIGLA-420）：
 * `usePerpMarkets` 只发布主 DEX，`useAllPerpMarkets` 发布全集，且两者共用一次取数。
 */
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { selectMarket } from "../../../application/market/activeMarketStore";
import { perpDexMultiverseDto } from "../../../infrastructure/__fixtures__/perpDexMultiverseDto";
import { useActiveCoin, useActiveMarket, useActiveMarketReconciler } from "./useActiveMarket";
import { useAllPerpMarkets, usePerpMarket, usePerpMarkets } from "./useMarketMid";

const getPerpDexMultiverseDto = vi.fn();

vi.mock("../../providers/perpsRuntimeSlot", () => ({
  usePerpsRuntime: () => ({ info: { getPerpDexMultiverseDto }, network: "testnet" }),
}));

const MAIN_DEX = { perpDex: null, universe: [{ name: "BTC" }, { name: "ETH" }] };
const XYZ_DEX = { perpDex: "xyz", universe: [{ name: "xyz:NVDA" }] };

function wrapper(multiverse = perpDexMultiverseDto([MAIN_DEX, XYZ_DEX])) {
  getPerpDexMultiverseDto.mockResolvedValue(multiverse);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  Wrapper.displayName = "QueryWrapper";
  return Wrapper;
}

describe("usePerpMarkets / useAllPerpMarkets", () => {
  it("默认视图只出主 DEX——multiverse 扩容不让 HIP-3 市场混进既有面", async () => {
    const { result } = renderHook(() => usePerpMarkets(), { wrapper: wrapper() });

    await waitFor(() => expect(result.current.markets.length).toBeGreaterThan(0));
    expect(result.current.markets.map((m) => m.coin)).toEqual(["BTC", "ETH"]);
  });

  it("useAllPerpMarkets 出全集（含 HIP-3）", async () => {
    const { result } = renderHook(() => useAllPerpMarkets(), { wrapper: wrapper() });

    await waitFor(() => expect(result.current.markets.length).toBeGreaterThan(0));
    expect(result.current.markets.map((m) => m.coin)).toEqual(["BTC", "ETH", "xyz:NVDA"]);
  });

  it("单市场 lookup 与 active reconciler 保留合法 HIP-3 canonical coin", async () => {
    selectMarket("xyz:NVDA");
    const { result } = renderHook(
      () => {
        useActiveMarketReconciler();
        return {
          lookup: usePerpMarket("xyz:NVDA"),
          activeMarket: useActiveMarket(),
          activeCoin: useActiveCoin(),
        };
      },
      { wrapper: wrapper() },
    );

    await waitFor(() => expect(result.current.lookup?.coin).toBe("xyz:NVDA"));
    expect(result.current.activeMarket?.coin).toBe("xyz:NVDA");
    expect(result.current.activeCoin).toBe("xyz:NVDA");
  });

  it("DEX roster 残缺时不把尚未发现的 HIP-3 canonical coin 回退主 DEX", async () => {
    selectMarket("xyz:NVDA");
    const { result } = renderHook(
      () => {
        useActiveMarketReconciler();
        return {
          activeCoin: useActiveCoin(),
          multiverse: useAllPerpMarkets(),
        };
      },
      {
        wrapper: wrapper(perpDexMultiverseDto([MAIN_DEX], false)),
      },
    );

    await waitFor(() => expect(result.current.multiverse.isLoading).toBe(false));
    expect(result.current.activeCoin).toBe("xyz:NVDA");
  });

  it("数据未到时 markets 跨渲染同一引用——`?? []` 的身份稳定靠 React Compiler 兜，不手写常量", () => {
    getPerpDexMultiverseDto.mockReturnValue(new Promise<never>(() => undefined));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result, rerender } = renderHook(() => useAllPerpMarkets().markets, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });

  it("两个 hook 共用同一份查询缓存，不重复打 HL", async () => {
    getPerpDexMultiverseDto.mockClear();

    const { result } = renderHook(() => ({ main: usePerpMarkets(), all: useAllPerpMarkets() }), {
      wrapper: wrapper(),
    });

    await waitFor(() => expect(result.current.all.markets.length).toBe(3));
    expect(getPerpDexMultiverseDto).toHaveBeenCalledTimes(1);
  });
});
