// @vitest-environment jsdom
/**
 * usePerpCollateralTokenIndex —— 某 dex 抵押币 token index 读投影（SIGLA-595 方案 2 index 侧）。
 *
 * 复用 multiverse 那一次取数（collateralTokens map，key `""` = 主 dex），零额外请求；
 * 主 dex / HIP-3 / multiverse 未就绪三态。符号由壳 join spot tokens，本 hook 只发 index。
 */
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { PerpMarket } from "../../../../domain/entities/PerpMarket";
import { perpDexMultiverseDto } from "../../../../infrastructure/__fixtures__/perpDexMultiverseDto";
import { usePerpCollateralTokenIndex } from "./usePerpDexMultiverse";

const getPerpDexMultiverseDto = vi.fn();

vi.mock("../../../providers/perpsRuntimeSlot", () => ({
  usePerpsRuntime: () => ({ info: { getPerpDexMultiverseDto }, network: "testnet" }),
}));

function market(coin: string, perpDex: string | null): PerpMarket {
  return new PerpMarket({
    coin,
    assetIndex: perpDex === null ? 1 : 110_001,
    szDecimals: 2,
    maxLeverage: 20,
    onlyIsolated: false,
    isDelisted: false,
    perpDex,
  });
}

const MULTIVERSE = perpDexMultiverseDto([
  { perpDex: null, collateralToken: 0, universe: [{ name: "BTC" }] },
  { perpDex: "xyz", collateralToken: 1452, universe: [{ name: "xyz:NVDA" }] },
]);

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  Wrapper.displayName = "QueryWrapper";
  return Wrapper;
}

describe("usePerpCollateralTokenIndex", () => {
  beforeEach(() => {
    getPerpDexMultiverseDto.mockReset();
    getPerpDexMultiverseDto.mockResolvedValue(MULTIVERSE);
  });

  it("主 dex（perpDex null）解析到空串键的 index（恒 0 = USDC，SIGLA-706）", async () => {
    const { result } = renderHook(() => usePerpCollateralTokenIndex(market("BTC", null)), {
      wrapper: wrapper(),
    });
    await vi.waitFor(() => expect(result.current).toBe(0));
  });

  it("HIP-3 市场按 dex 名解析到该 dex 的抵押币 index", async () => {
    const { result } = renderHook(() => usePerpCollateralTokenIndex(market("xyz:NVDA", "xyz")), {
      wrapper: wrapper(),
    });
    await vi.waitFor(() => expect(result.current).toBe(1452));
  });

  it("market 为 undefined → undefined（壳据此降级 base 单位）", () => {
    const { result } = renderHook(() => usePerpCollateralTokenIndex(undefined), {
      wrapper: wrapper(),
    });
    expect(result.current).toBeUndefined();
  });

  it("multiverse 未就绪 / dex 缺席 → undefined，不臆造 0", async () => {
    getPerpDexMultiverseDto.mockResolvedValue(perpDexMultiverseDto([], false));
    const { result } = renderHook(
      () => usePerpCollateralTokenIndex(market("xyz:OTHER", "other-dex")),
      { wrapper: wrapper() },
    );
    await vi.waitFor(() => expect(getPerpDexMultiverseDto).toHaveBeenCalled());
    expect(result.current).toBeUndefined();
  });
});
