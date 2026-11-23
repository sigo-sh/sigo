// @vitest-environment jsdom
/**
 * usePriceHistories 的**四态区分**（ADR-0051 集成层）——真 React Query + 可编程的 fetch 替身。
 *
 * 测的就是这个 hook 存在的理由：空 `points` 同时是「还没取」「取回来就是没有」「响应缺这条腿」
 * 「整批取失败」四件事，光看数组分辨不出（见文件头 `PriceHistoriesResult` 的注释）。状态是 hook
 * 才有的知识，分不出来的代价是壳把一次网络故障渲成「这个市场没有历史」——SIGLA-544 的 mobile
 * 概率图正是这个形状，故这里把 `isError` 与 `isLoading` 的分工钉死。
 */
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { usePriceHistories } from "./usePriceHistories";

vi.mock("../../../infrastructure/clob/fetchBatchPriceHistory", () => ({
  fetchBatchPriceHistory: vi.fn(),
}));

const { fetchBatchPriceHistory } =
  await import("../../../infrastructure/clob/fetchBatchPriceHistory");
const fetchMock = vi.mocked(fetchBatchPriceHistory);

function wrapper() {
  // 关重试：本测试问的是「失败怎么报」，不是「重试几次」。
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Wrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children);
  }
  return Wrapper;
}

afterEach(() => vi.clearAllMocks());

describe("usePriceHistories 的四态", () => {
  it("整批失败 → isError 为真、isLoading 落回假（壳据此渲失败态 + 重试口，而不是「暂无历史」）", async () => {
    fetchMock.mockRejectedValue(new Error("batch 400"));

    const { result } = renderHook(() => usePriceHistories(["yes-1"], "1m"), {
      wrapper: wrapper(),
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.isLoading).toBe(false);
    // 失败时仍按入参补齐空序列——壳不必为失败态另走一条形状。
    expect(result.current.series).toEqual([{ tokenId: "yes-1", points: [] }]);

    // 重取口必须真的再打一次：没有它，失败态就是 30s（自动重取周期）的死屏。
    fetchMock.mockResolvedValue(new Map([["yes-1", []]]));
    result.current.refetch();
    await waitFor(() => expect(result.current.isError).toBe(false));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("取回来就是没有（响应缺这条腿）→ 空点集但 isError 为假", async () => {
    fetchMock.mockResolvedValue(new Map());

    const { result } = renderHook(() => usePriceHistories(["yes-1"], "1m"), {
      wrapper: wrapper(),
    });

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.isError).toBe(false);
    expect(result.current.series).toEqual([{ tokenId: "yes-1", points: [] }]);
  });

  it("零腿 → 压根不发请求，且**不**判成永远在加载", () => {
    const { result } = renderHook(() => usePriceHistories([], "1m"), { wrapper: wrapper() });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isError).toBe(false);
    expect(result.current.series).toEqual([]);
  });
});
