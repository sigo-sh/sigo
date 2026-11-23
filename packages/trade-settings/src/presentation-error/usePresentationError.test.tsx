// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { setDisplayVerboseErrors, tradeSettingsStore } from "../store/tradeSettingsStore";
import { usePresentationError } from "./usePresentationError";

describe("usePresentationError", () => {
  beforeEach(() => {
    act(() => tradeSettingsStore.getState().resetTab("feature", "testnet"));
  });

  it("默认（fresh / reset）只投影摘要——偏好默认 OFF", () => {
    const { result } = renderHook(() =>
      usePresentationError({
        summary: "Failed to enable trading",
        cause: new Error("RPC endpoint unavailable"),
      }),
    );

    expect(result.current).toEqual({ summary: "Failed to enable trading" });
  });

  it("开关切到 ON 后附加净化详情，切回 OFF 后详情消失且摘要不变", () => {
    const { result } = renderHook(() =>
      usePresentationError({
        summary: "Failed to enable trading",
        cause: new Error("RPC endpoint unavailable"),
      }),
    );

    act(() => setDisplayVerboseErrors(true));
    expect(result.current).toEqual({
      summary: "Failed to enable trading",
      detail: "RPC endpoint unavailable",
    });

    act(() => setDisplayVerboseErrors(false));
    expect(result.current).toEqual({ summary: "Failed to enable trading" });
  });

  it("开关 ON 时未命中 allowlist 的自由文本仍只留摘要", () => {
    const { result } = renderHook(() =>
      usePresentationError({
        summary: "Deposit failed",
        cause: new Error("Authorization: Bearer top-secret-token"),
      }),
    );

    act(() => setDisplayVerboseErrors(true));
    expect(result.current).toEqual({ summary: "Deposit failed" });
  });
});
