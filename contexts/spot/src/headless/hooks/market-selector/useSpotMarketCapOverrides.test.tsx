// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { ApiConfig } from "@sigla/shared-kernel";
import { createTestPlatformRuntime } from "@sigla/shared-kernel/testing";

import { useSpotMarketCapOverrides } from "./useSpotMarketCapOverrides";

/**
 * jsdom 里拿相对 URL 构造 `Request` 直接 `Failed to parse URL`（同
 * `contexts/prediction/.../fetchSurfaceApi.test.ts` 的处理）——注入 API origin 把它变成绝对 URL。
 * 生产上由壳的平台运行时提供（ADR-0083 D8）；这里经 fake 平台运行时的 `api` 覆盖注入。
 */
const API_ORIGIN = "https://api.sigla.test";

/** 每个用例一份干净 client（`retry: false`——失败路径要立刻落到静默空表，不等重试）。 */
function wrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const platform = createTestPlatformRuntime({ api: new ApiConfig(API_ORIGIN) });
  function QueryWrapper({ children }: { children: ReactNode }) {
    return (
      <RuntimeRegistryProvider create={() => [bindRuntime(platformRuntimeSlot, platform)]}>
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      </RuntimeRegistryProvider>
    );
  }
  return QueryWrapper;
}

function stubFetch(response: Response | Error): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(() =>
    response instanceof Error ? Promise.reject(response) : Promise.resolve(response.clone()),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("useSpotMarketCapOverrides", () => {
  it("enabled=false 时不发请求（懒取；D6）", () => {
    const fetchMock = stubFetch(jsonResponse({ marketCaps: { BTC: "1" } }));

    const { result } = renderHook(() => useSpotMarketCapOverrides(false), { wrapper: wrapper() });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.size).toBe(0);
  });

  it("打开后取一次 /api/market/v1/spot-market-caps，值转成 BigNumber", async () => {
    const fetchMock = stubFetch(
      jsonResponse({ marketCaps: { BTC: "1558854578413.7", "2z": "1000" } }),
    );

    const { result } = renderHook(() => useSpotMarketCapOverrides(true), { wrapper: wrapper() });

    await waitFor(() => expect(result.current.size).toBe(2));
    // ky 把 Request 对象喂 fetch —— 断言落在它的 `url` 上。
    expect((fetchMock.mock.calls[0]?.[0] as Request).url).toBe(
      `${API_ORIGIN}/api/market/v1/spot-market-caps`,
    );
    expect(result.current.get("BTC")?.toFixed()).toBe("1558854578413.7");
    // 键一律归一成大写——`displayedSpotMarketCap` 按大写 base 精确匹配（D4）。
    expect(result.current.get("2Z")?.toFixed()).toBe("1000");
  });

  it("丢弃非法 / 非正的值（覆盖优先级最高，假值会顶掉真自算值）", async () => {
    stubFetch(jsonResponse({ marketCaps: { BTC: "1000", ETH: "abc", SOL: "0", XPL: "" } }));

    const { result } = renderHook(() => useSpotMarketCapOverrides(true), { wrapper: wrapper() });

    await waitFor(() => expect(result.current.size).toBe(1));
    expect(result.current.get("BTC")?.toFixed()).toBe("1000");
  });

  it("上游 502 → 静默空表（不抛、不阻塞调用方）", async () => {
    stubFetch(jsonResponse({ error: "upstream unavailable" }, 502));

    const { result } = renderHook(() => useSpotMarketCapOverrides(true), { wrapper: wrapper() });

    await waitFor(() => expect(result.current.size).toBe(0));
  });

  it("网络整个挂掉 → 静默空表", async () => {
    stubFetch(new Error("network down"));

    const { result } = renderHook(() => useSpotMarketCapOverrides(true), { wrapper: wrapper() });

    await waitFor(() => expect(result.current.size).toBe(0));
  });

  it("响应缺 marketCaps 字段（新客户端打旧 Worker）→ 空表", async () => {
    stubFetch(jsonResponse({}));

    const { result } = renderHook(() => useSpotMarketCapOverrides(true), { wrapper: wrapper() });

    await waitFor(() => expect(result.current.size).toBe(0));
  });
});
