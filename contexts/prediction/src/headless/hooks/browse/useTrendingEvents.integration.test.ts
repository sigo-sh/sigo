// @vitest-environment jsdom
/**
 * useTrendingEvents —— 取数接线（ADR-0085 D3：改打自家 BFF；`tagSlug` 那条死管线一并拔掉）。
 *
 * 盯死两条：① 打的是 BFF fetcher、不带任何参数（口径整条钉在服务端）；② `enabled:false` 一发不发
 * （分类页走各自 bespoke / facet surface，白拉一发 trending 正是本 hook 历史上的浪费）。
 * mock 掉真 fetcher，只验 hook → fetcher 的接线。
 */
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { fetchTrendingApi } from "../../../infrastructure/api/fetchTrendingApi";
import { useTrendingEvents } from "./useTrendingEvents";

vi.mock("../../../infrastructure/api/fetchTrendingApi", () => ({
  fetchTrendingApi: vi.fn(() => Promise.resolve([])),
}));

const mockFetch = vi.mocked(fetchTrendingApi);

/** 取数的 API origin 从平台运行时注入（ADR-0341）；断言 hook 把同一个 `api` 传给 fetcher。 */
const platform = createTestPlatformRuntime();

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function QueryWrapper({ children }: { children: ReactNode }) {
    return createElement(
      RuntimeRegistryProvider,
      { create: () => [bindRuntime(platformRuntimeSlot, platform)] },
      createElement(QueryClientProvider, { client }, children),
    );
  };
}

afterEach(() => {
  mockFetch.mockClear();
});

describe("useTrendingEvents — 取数接线", () => {
  it("默认：打 BFF fetcher，只带注入的 api + AbortSignal（无 tagSlug / limit 参可传）", async () => {
    renderHook(() => useTrendingEvents({ demand: ACTIVE_MARKET_DATA_DEMAND }), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());

    const args = mockFetch.mock.calls[0]!;
    expect(args).toHaveLength(2);
    expect(args[0]).toBe(platform.api);
    expect(args[1]).toBeInstanceOf(AbortSignal);
  });

  it("enabled:false：一发不发（分类页由各自的 surface 取数）", async () => {
    renderHook(() => useTrendingEvents({ enabled: false, demand: ACTIVE_MARKET_DATA_DEMAND }), {
      wrapper: makeWrapper(),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockFetch).not.toHaveBeenCalled();
  });
});
