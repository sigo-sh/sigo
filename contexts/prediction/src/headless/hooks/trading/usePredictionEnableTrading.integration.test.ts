// @vitest-environment jsdom
/**
 * usePredictionEnableTrading —— 逐步连签编排接线（session.runStep 是被测边界外）。
 *
 * 盯的是「逐步手动」引入的新时序（ADR-0067 Addendum）：
 * ① 单步跑完进度前进；② **同一次弹窗内跨步复用同一 session**；③ **reset() 起新 session 且进度清零**；
 * ④ 某步抛错不前进、可原地重试。
 */
import { createElement, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { PredictionSetupStep } from "../../../application/tradingGate";
import type { PolymarketWalletSession } from "../../../infrastructure/secure-client/polymarketWalletSession";
import { usePredictionEnableTrading } from "./usePredictionEnableTrading";

function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  return function QueryWrapper({ children }: { children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children);
  };
}

const BOTH_STEPS = ["deploy", "approve"] as const;

function fakeSession(runStep: PolymarketWalletSession["runStep"]): PolymarketWalletSession {
  return {
    runStep,
    withdraw: () => Promise.reject(new Error("本套测试不走提现")),
  };
}

describe("usePredictionEnableTrading", () => {
  it("单步跑完 → completed 记账、activeStep 前进到下一步", async () => {
    const runStep = vi.fn(() => Promise.resolve());
    const createSession = vi.fn(() => fakeSession(runStep));
    const { result } = renderHook(
      () => usePredictionEnableTrading({ steps: BOTH_STEPS, createSession }),
      { wrapper: makeWrapper() },
    );

    expect(result.current.activeStep).toBe("deploy");

    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.runStep("deploy");
    });

    expect(ok).toBe(true);
    expect(runStep).toHaveBeenCalledWith("deploy");
    expect(result.current.completed).toEqual(["deploy"]);
    expect(result.current.activeStep).toBe("approve");
  });

  it("同一次弹窗内跨步复用同一 session（一次 Enable Trading = 一个 SecureClient）", async () => {
    const runStep = vi.fn((_step: PredictionSetupStep) => Promise.resolve());
    const createSession = vi.fn(() => fakeSession(runStep));
    const { result } = renderHook(
      () => usePredictionEnableTrading({ steps: BOTH_STEPS, createSession }),
      { wrapper: makeWrapper() },
    );

    await act(async () => {
      await result.current.runStep("deploy");
    });
    await act(async () => {
      await result.current.runStep("approve");
    });

    expect(runStep.mock.calls.map((c) => c[0])).toEqual(["deploy", "approve"]);
    // 🔴 这条是逐步手动的核心时序：两步共用一个 session，不是每步现起一个。
    expect(createSession).toHaveBeenCalledTimes(1);
    expect(result.current.completed).toEqual(["deploy", "approve"]);
    expect(result.current.activeStep).toBeNull();
  });

  it("reset() 起新 session 且进度清零（每次弹窗打开重置）", async () => {
    const createSession = vi.fn(() => fakeSession(vi.fn(() => Promise.resolve())));
    const { result } = renderHook(
      () => usePredictionEnableTrading({ steps: BOTH_STEPS, createSession }),
      { wrapper: makeWrapper() },
    );

    await act(async () => {
      await result.current.runStep("deploy");
    });
    expect(result.current.completed).toEqual(["deploy"]);

    act(() => {
      result.current.reset();
    });
    expect(result.current.completed).toEqual([]);
    expect(result.current.activeStep).toBe("deploy");

    await act(async () => {
      await result.current.runStep("deploy");
    });
    // 第一次 runStep 建一个、reset 后再建一个 ⇒ 两个 session。
    expect(createSession).toHaveBeenCalledTimes(2);
  });

  it("isDone：不在本次缺口里的步骤恒为已完成（降级路径的 deploy）", async () => {
    const createSession = vi.fn(() => fakeSession(vi.fn(() => Promise.resolve())));
    // 自愈降级路径：缺口只有 approve，deploy 早就做过了。
    const { result } = renderHook(
      () => usePredictionEnableTrading({ steps: ["approve"], createSession }),
      { wrapper: makeWrapper() },
    );

    expect(result.current.isDone("deploy")).toBe(true);
    expect(result.current.isDone("approve")).toBe(false);
    expect(result.current.activeStep).toBe("approve");

    await act(async () => {
      await result.current.runStep("approve");
    });
    expect(result.current.isDone("approve")).toBe(true);
    expect(result.current.activeStep).toBeNull();
  });

  it("某步抛错 → 返回 false、error 暴露、进度不前进，可原地重试", async () => {
    let failNext = true;
    const runStep = vi.fn(() => {
      if (failNext) {
        failNext = false;
        return Promise.reject(new Error("boom"));
      }
      return Promise.resolve();
    });
    const createSession = vi.fn(() => fakeSession(runStep));
    const { result } = renderHook(
      () => usePredictionEnableTrading({ steps: BOTH_STEPS, createSession }),
      { wrapper: makeWrapper() },
    );

    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.runStep("deploy");
    });

    expect(ok).toBe(false);
    await waitFor(() => expect(result.current.error?.message).toBe("boom"));
    expect(result.current.completed).toEqual([]);
    expect(result.current.activeStep).toBe("deploy");

    // 原地重试：session 不重建（其内部 client 缓存失败即自清 ⇒ 幂等重跑）。
    await act(async () => {
      ok = await result.current.runStep("deploy");
    });
    expect(ok).toBe(true);
    expect(result.current.completed).toEqual(["deploy"]);
    expect(createSession).toHaveBeenCalledTimes(1);
  });
});
