// @vitest-environment jsdom
/**
 * usePredictionPositions —— 身份 seam + 统计卡同源的接线。
 *
 * 盯死三条：① 无地址 = **不发请求**（不是「查了个空」——两者在空态上必须区分得出，见 08）；
 * ② 换地址 = 换 queryKey（不复用上一个账户的持仓——那会把别人的钱显示给用户）；
 * ③ 统计卡与表**同源同时刻**（同一份响应聚合，非二次请求）。
 * mock 掉 `fetchPositions`，只验 hook → fetch 的接线（取数契约本身在 fetchPositions 的测试里）。
 */
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PredictionPosition } from "../../../domain/entities/PredictionPosition";
import { fetchPositions } from "../../../infrastructure/data-api/fetchPositions";
import { usePredictionPositions } from "./usePredictionPositions";

vi.mock("../../../infrastructure/data-api/fetchPositions", () => ({
  fetchPositions: vi.fn(() => Promise.resolve([])),
}));

const mockFetch = vi.mocked(fetchPositions);

function position(currentValue: number, cashPnl: number, initialValue: number) {
  return new PredictionPosition({
    asset: `0x${currentValue}`,
    conditionId: "0xc",
    size: 1,
    avgPrice: 0,
    initialValue,
    currentValue,
    cashPnl,
    percentPnl: 0,
    totalBought: 1,
    realizedPnl: 2,
    curPrice: 0,
    redeemable: false,
    title: "t",
    icon: null,
    eventSlug: null,
    outcome: "Yes",
  });
}

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function QueryWrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children);
  };
}

afterEach(() => {
  mockFetch.mockClear();
});

describe("usePredictionPositions — 身份 seam", () => {
  it("🔴 无地址 → 不发请求（「没有查询对象」≠「查了个空」）", async () => {
    const { result } = renderHook(() => usePredictionPositions(undefined), {
      wrapper: makeWrapper(),
    });
    // 给 React Query 一个发请求的机会，再断言它没发。
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(mockFetch).not.toHaveBeenCalled();
    expect(result.current.positions).toEqual([]);
  });

  it("有地址 → 透传到 fetchPositions", async () => {
    renderHook(() => usePredictionPositions("0xabc"), { wrapper: makeWrapper() });
    await waitFor(() =>
      expect(mockFetch).toHaveBeenCalledWith(expect.objectContaining({ account: "0xabc" })),
    );
  });

  it("换地址 = 换 queryKey：各触发自己的 fetch（绝不复用上一个账户的持仓）", async () => {
    const { rerender } = renderHook(({ a }: { a: string }) => usePredictionPositions(a), {
      wrapper: makeWrapper(),
      initialProps: { a: "0xaaa" },
    });
    await waitFor(() =>
      expect(mockFetch).toHaveBeenCalledWith(expect.objectContaining({ account: "0xaaa" })),
    );

    rerender({ a: "0xbbb" });
    await waitFor(() =>
      expect(mockFetch).toHaveBeenCalledWith(expect.objectContaining({ account: "0xbbb" })),
    );
  });
});

describe("usePredictionPositions — 统计卡同源", () => {
  it("summary 由同一份响应聚合（非二次请求）——三个数与逐行 Σ 一致", async () => {
    mockFetch.mockResolvedValueOnce([position(100, 10, 90), position(200, -5, 205)]);
    const { result } = renderHook(() => usePredictionPositions("0xabc"), {
      wrapper: makeWrapper(),
    });

    await waitFor(() => expect(result.current.positions).toHaveLength(2));
    expect(result.current.summary.positionValue.toString()).toBe("300");
    expect(result.current.summary.unrealizedPnl.toString()).toBe("5");
    expect(result.current.summary.realizedPnl.toString()).toBe("4");
    // 只打了一次——统计卡没有自己的第二真相源（不调 /value）。
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("空集：summary 三个数为 0、% 为 null（不炸、不渲 NaN）", async () => {
    const { result } = renderHook(() => usePredictionPositions("0xabc"), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.summary.positionValue.isZero()).toBe(true);
    expect(result.current.summary.unrealizedPnlPercent).toBeNull();
  });

  it("取数失败 → isError + error 露出（撞顶要在 UI 响亮报出）", async () => {
    mockFetch.mockRejectedValueOnce(new Error("boom"));
    const { result } = renderHook(() => usePredictionPositions("0xabc"), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error?.message).toBe("boom");
  });
});
