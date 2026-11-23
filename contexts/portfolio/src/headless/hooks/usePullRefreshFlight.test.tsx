// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { usePullRefreshFlight } from "./usePullRefreshFlight";

/** 手动释放的 run：单飞与转圈都要在「还在飞」那一刻断言。 */
function deferredRun() {
  let release: () => void = () => {};
  const run = vi.fn(() => new Promise<void>((resolve) => (release = () => resolve())));
  return { run, release: () => release() };
}

describe("手势刷新的单飞与受控转圈（SIGLA-642）", () => {
  it("一发手势跑一次 run，转圈跟着它开", async () => {
    const { run, release } = deferredRun();
    const { result } = renderHook(() => usePullRefreshFlight(run));

    await act(async () => {
      void result.current.refresh();
    });
    expect(run).toHaveBeenCalledTimes(1);
    expect(result.current.isRefreshing).toBe(true);

    await act(async () => {
      release();
    });
    expect(result.current.isRefreshing).toBe(false);
  });

  it("单飞：上一发还没落地时再拉是 no-op", async () => {
    const { run, release } = deferredRun();
    const { result } = renderHook(() => usePullRefreshFlight(run));

    await act(async () => {
      void result.current.refresh();
      void result.current.refresh();
    });

    expect(run).toHaveBeenCalledTimes(1);
    await act(async () => {
      release();
    });
  });

  it("落地之后可以再拉——单飞不是一次性闸", async () => {
    const first = deferredRun();
    const { result, rerender } = renderHook(({ run }) => usePullRefreshFlight(run), {
      initialProps: { run: first.run },
    });

    await act(async () => {
      void result.current.refresh();
    });
    await act(async () => {
      first.release();
    });
    await act(async () => {
      void result.current.refresh();
    });

    expect(first.run).toHaveBeenCalledTimes(2);
    await act(async () => {
      first.release();
    });
    rerender({ run: first.run });
  });

  it("run 失败也要把转圈关掉并恢复可再拉，不把圈钉死", async () => {
    const run = vi.fn(() => Promise.reject(new Error("boom")));
    const { result } = renderHook(() => usePullRefreshFlight(run));

    await act(async () => {
      await result.current.refresh().catch(() => undefined);
    });

    expect(result.current.isRefreshing).toBe(false);

    await act(async () => {
      await result.current.refresh().catch(() => undefined);
    });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("转圈不受来源 query 的后台轮询影响——它只认手势", () => {
    const { run } = deferredRun();
    const { result } = renderHook(() => usePullRefreshFlight(run));

    // 没有手势就没有圈，哪怕底下的 query 正被 5s / 60s 轮询打着。
    expect(result.current.isRefreshing).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });
});
