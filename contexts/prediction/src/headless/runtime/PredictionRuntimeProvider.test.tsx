// @vitest-environment jsdom
import { createElement, type ReactNode } from "react";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import type { PredictionRuntime } from "./predictionRuntime";
import { PredictionRuntimeProvider } from "./PredictionRuntimeProvider";
import { usePredictionRuntime } from "./predictionRuntimeSlot";

describe("PredictionRuntimeProvider", () => {
  it("provider 缺失时响亮失败", () => {
    expect(() => renderHook(() => usePredictionRuntime())).toThrow(/runtime "prediction" 未注入/);
  });

  it("每次 mount 只创建一个 runtime，并把同一实例发布给 hooks", () => {
    const runtime = {} as PredictionRuntime;
    const createRuntime = vi.fn(() => runtime);
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(PredictionRuntimeProvider, { deps: { createRuntime } }, children);

    const { result, rerender } = renderHook(() => usePredictionRuntime(), { wrapper });
    rerender();

    expect(createRuntime).toHaveBeenCalledTimes(1);
    expect(result.current).toBe(runtime);
  });
});
