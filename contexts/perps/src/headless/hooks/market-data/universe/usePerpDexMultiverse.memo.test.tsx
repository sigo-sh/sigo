// @vitest-environment jsdom
/**
 * ADR-0169 记忆化实测：缓存放 DTO、实体经 `select` + WeakMap 投影后，N 个 observer × 多次 render
 * 对同一份 DTO 只构造一遍实体（916 个市场 = 916 次 `new PerpMarket`，不随 observer / render 放大）。
 */
import type { ReactNode } from "react";
import { dehydrate, hydrate, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { PerpMarket } from "../../../../domain/entities/PerpMarket";
import { perpDexMultiverseDto } from "../../../../infrastructure/__fixtures__/perpDexMultiverseDto";
import { usePerpDexMultiverse } from "./usePerpDexMultiverse";

const constructed = vi.hoisted(() => ({ count: 0 }));

vi.mock("../../../../domain/entities/PerpMarket", async (importOriginal) => {
  const original = await importOriginal<typeof import("../../../../domain/entities/PerpMarket")>();
  class CountingPerpMarket extends original.PerpMarket {
    constructor(...args: ConstructorParameters<typeof original.PerpMarket>) {
      super(...args);
      constructed.count += 1;
    }
  }
  return { ...original, PerpMarket: CountingPerpMarket };
});

const getPerpDexMultiverseDto = vi.fn();
const runtimeNetwork = vi.hoisted(() => ({ current: "testnet" as "testnet" | "mainnet" }));

vi.mock("../../../providers/perpsRuntimeSlot", () => ({
  usePerpsRuntime: () => ({ info: { getPerpDexMultiverseDto }, network: runtimeNetwork.current }),
}));

const MARKET_COUNT = 916;
const OBSERVERS = 8;
const RERENDERS = 20;

describe("usePerpDexMultiverse 记忆化", () => {
  it(`${String(OBSERVERS)} 个 observer × ${String(RERENDERS)} 次 render × refetch 同内容：实体只建一遍`, async () => {
    const universe = Array.from({ length: MARKET_COUNT }, (_, i) => ({ name: `C${String(i)}` }));
    // 每次 queryFn 返回**新对象、同内容**——模拟 60s 轮询；structural sharing 应保住旧 DTO 引用。
    getPerpDexMultiverseDto.mockImplementation(() =>
      Promise.resolve(perpDexMultiverseDto([{ perpDex: null, universe }])),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    constructed.count = 0;

    const { result, rerender } = renderHook(
      () => Array.from({ length: OBSERVERS }, () => usePerpDexMultiverse().data),
      { wrapper },
    );
    await waitFor(() => expect(result.current[0]?.markets.length).toBe(MARKET_COUNT));
    const first = result.current[0];
    for (let i = 0; i < RERENDERS; i += 1) rerender();
    await act(() => client.refetchQueries({ queryKey: ["perps", "multiverse"] }));

    expect(getPerpDexMultiverseDto).toHaveBeenCalledTimes(2);
    expect(result.current.every((data) => data === first)).toBe(true);
    expect(constructed.count).toBe(MARKET_COUNT);
  });

  it('queryKey 是全原语 `["perps","multiverse", network]`——可序列化、可按前缀失效', async () => {
    getPerpDexMultiverseDto.mockResolvedValue(perpDexMultiverseDto([]));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => usePerpDexMultiverse(), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const keys = client
      .getQueryCache()
      .getAll()
      .map((q) => q.queryKey);
    expect(keys).toEqual([["perps", "multiverse", "testnet"]]);
  });

  it("dehydrate → JSON 往返 → hydrate 进新 client：恢复的条目命中（不发请求）且投影出真实体", async () => {
    getPerpDexMultiverseDto.mockReset();
    getPerpDexMultiverseDto.mockResolvedValue(
      perpDexMultiverseDto([
        { perpDex: null, universe: [{ name: "BTC", marginTableId: 40 }] },
        { perpDex: "xyz", collateralToken: 1452, universe: [{ name: "xyz:NVDA" }] },
      ]),
    );
    const source = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const sourceWrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={source}>{children}</QueryClientProvider>
    );
    const live = renderHook(() => usePerpDexMultiverse(), { wrapper: sourceWrapper });
    await waitFor(() => expect(live.result.current.isSuccess).toBe(true));

    // 模拟 persister：整份 dehydrated state 走一遍 JSON（mobile KV 落盘的同一条路）。
    const persisted = JSON.parse(JSON.stringify(dehydrate(source))) as ReturnType<typeof dehydrate>;
    getPerpDexMultiverseDto.mockClear();
    const restored = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    hydrate(restored, persisted);
    const restoredWrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={restored}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => usePerpDexMultiverse(), { wrapper: restoredWrapper });

    // 首帧即有数据：key 哈希对上了（network 原语，不是 repository 实例）。
    const data = result.current.data;
    expect(data?.markets[0]).toBeInstanceOf(PerpMarket);
    expect(data?.markets.map((m) => m.coin)).toEqual(["BTC", "xyz:NVDA"]);
    expect(data?.markets[0]?.marginTiers[0]?.maxLeverage).toBe(40);
    expect(data?.collateralTokens.get("xyz")).toBe(1452);
    expect(getPerpDexMultiverseDto).not.toHaveBeenCalled();
  });

  it("testnet / mainnet 分键：同一 QueryClient 下两网缓存互不串", async () => {
    getPerpDexMultiverseDto.mockReset();
    getPerpDexMultiverseDto.mockImplementation(() =>
      Promise.resolve(
        perpDexMultiverseDto([
          {
            perpDex: null,
            universe: [{ name: runtimeNetwork.current === "testnet" ? "TBTC" : "BTC" }],
          },
        ]),
      ),
    );
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );

    runtimeNetwork.current = "testnet";
    const testnet = renderHook(() => usePerpDexMultiverse(), { wrapper });
    await waitFor(() => expect(testnet.result.current.data?.markets[0]?.coin).toBe("TBTC"));
    testnet.unmount();

    runtimeNetwork.current = "mainnet";
    const mainnet = renderHook(() => usePerpDexMultiverse(), { wrapper });
    // 首帧不得拿到 testnet 那份缓存。
    expect(mainnet.result.current.data).toBeUndefined();
    await waitFor(() => expect(mainnet.result.current.data?.markets[0]?.coin).toBe("BTC"));
    expect(getPerpDexMultiverseDto).toHaveBeenCalledTimes(2);
    runtimeNetwork.current = "testnet";
  });
});
