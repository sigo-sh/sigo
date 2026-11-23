// @vitest-environment jsdom
/**
 * 可发现 Perp Dex 集合（ADR-0142 §4）：只收归入 Crypto / TradFi 的 live HIP-3 dex。
 */
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { perpDexMultiverseDto } from "../../../../infrastructure/__fixtures__/perpDexMultiverseDto";
import { useDiscoverablePerpDexes } from "./useDiscoverablePerpDexes";

const getPerpDexMultiverseDto = vi.fn();
const getPerpCategories = vi.fn();

vi.mock("../../../providers/perpsRuntimeSlot", () => ({
  usePerpsRuntime: () => ({
    info: { getPerpDexMultiverseDto, getPerpCategories },
    network: "testnet",
  }),
}));

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  Wrapper.displayName = "QueryWrapper";
  return Wrapper;
}

describe("useDiscoverablePerpDexes", () => {
  beforeEach(() => {
    getPerpDexMultiverseDto.mockReset();
    getPerpCategories.mockReset();
    getPerpDexMultiverseDto.mockResolvedValue(
      perpDexMultiverseDto([
        { perpDex: null, universe: [{ name: "BTC" }] },
        { perpDex: "xyz", universe: [{ name: "xyz:NVDA" }] },
        { perpDex: "para", universe: [{ name: "para:10Y" }] },
        // HIP-3 的 delisted 不发布 ⇒ km 只剩 delisted、不可发现。
        { perpDex: "km", universe: [{ name: "km:GOLD", isDelisted: true }] },
        { perpDex: "test", universe: [{ name: "test:FOO" }] },
      ]),
    );
    getPerpCategories.mockResolvedValue([
      ["xyz:NVDA", "stocks"],
      ["para:10Y", "rates"],
      ["km:GOLD", "commodities"],
    ]);
  });

  it("只收可发现 HIP-3 dex：无类别 dex、只剩 delisted 的 dex、测试 dex 都不收", async () => {
    const { result } = renderHook(() => useDiscoverablePerpDexes(), { wrapper: wrapper() });

    await waitFor(() => expect(result.current.size).toBe(1));
    expect([...result.current]).toEqual(["xyz"]);
  });

  it("perpCategories 失败时为空集", async () => {
    getPerpCategories.mockRejectedValue(new Error("perpCategories unavailable"));

    const { result } = renderHook(() => useDiscoverablePerpDexes(), { wrapper: wrapper() });

    await waitFor(() => expect(getPerpCategories).toHaveBeenCalled());
    await waitFor(() => expect(getPerpDexMultiverseDto).toHaveBeenCalled());
    expect(result.current.size).toBe(0);
  });
});
