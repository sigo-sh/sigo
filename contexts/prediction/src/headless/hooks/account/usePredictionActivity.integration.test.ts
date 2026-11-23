// @vitest-environment jsdom
/**
 * usePredictionActivity —— 分页续取 + 身份 seam（本仓第一个 useInfiniteQuery，故接线要盯死）。
 */
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PredictionActivity } from "../../../domain/entities/PredictionActivity";
import { fetchActivity } from "../../../infrastructure/data-api/fetchActivity";
import { usePredictionActivity } from "./usePredictionActivity";

vi.mock("../../../infrastructure/data-api/fetchActivity", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../infrastructure/data-api/fetchActivity")>();
  return { ...actual, fetchActivity: vi.fn() };
});

const mockFetch = vi.mocked(fetchActivity);

function activity(id: string) {
  return new PredictionActivity({
    id,
    type: "TRADE",
    timestamp: 1,
    size: 1,
    usdcSize: 1,
    price: 0.5,
    side: "BUY",
    title: "t",
    icon: null,
    eventSlug: null,
    outcome: "Yes",
  });
}

/** 一页：n 行活动 + 服务端原始行数（分页判据看后者）。 */
const page = (n: number, rawCount = n) => ({
  activities: Array.from({ length: n }, (_, i) => activity(`${rawCount}:${i}`)),
  rawCount,
});

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function QueryWrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children);
  };
}

afterEach(() => {
  mockFetch.mockReset();
});

describe("usePredictionActivity — 身份 seam", () => {
  it("🔴 无地址 → 不发请求", async () => {
    const { result } = renderHook(() => usePredictionActivity(undefined), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.current.activities).toEqual([]);
  });

  it("有地址 → 从 offset 0 起拉", async () => {
    mockFetch.mockResolvedValue(page(3));
    renderHook(() => usePredictionActivity("0xabc"), { wrapper: makeWrapper() });
    await waitFor(() =>
      expect(mockFetch).toHaveBeenCalledWith(
        expect.objectContaining({ account: "0xabc", offset: 0 }),
      ),
    );
  });
});

describe("usePredictionActivity — 分页续取", () => {
  it("满页 → hasNextPage；Load more 按 offset 递增取下一页并拼接", async () => {
    mockFetch.mockResolvedValueOnce(page(100)).mockResolvedValueOnce(page(40));
    const { result } = renderHook(() => usePredictionActivity("0xabc"), {
      wrapper: makeWrapper(),
    });

    await waitFor(() => expect(result.current.activities).toHaveLength(100));
    expect(result.current.hasNextPage).toBe(true);

    result.current.fetchNextPage();

    await waitFor(() => expect(result.current.activities).toHaveLength(140));
    expect(mockFetch).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 100 }));
    // 第二页不满 → 到底。
    await waitFor(() => expect(result.current.hasNextPage).toBe(false));
  });

  it("首页不满 → 没有下一页（不给假的 Load more）", async () => {
    mockFetch.mockResolvedValue(page(7));
    const { result } = renderHook(() => usePredictionActivity("0xabc"), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.activities).toHaveLength(7));
    expect(result.current.hasNextPage).toBe(false);
  });

  it("🔴 分页判据用 rawCount：一页里过滤掉几行，Load more 也不得提前消失", async () => {
    // 服务端原始 100 行（满页），过滤后只剩 98 ⇒ 仍然还有下一页。
    mockFetch.mockResolvedValue(page(98, 100));
    const { result } = renderHook(() => usePredictionActivity("0xabc"), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.activities).toHaveLength(98));
    expect(result.current.hasNextPage).toBe(true);
  });

  it("空集不炸、无下一页", async () => {
    mockFetch.mockResolvedValue(page(0));
    const { result } = renderHook(() => usePredictionActivity("0xabc"), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.activities).toEqual([]);
    expect(result.current.hasNextPage).toBe(false);
  });

  it("取数失败 → isError", async () => {
    mockFetch.mockRejectedValue(new Error("boom"));
    const { result } = renderHook(() => usePredictionActivity("0xabc"), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
  });
});
