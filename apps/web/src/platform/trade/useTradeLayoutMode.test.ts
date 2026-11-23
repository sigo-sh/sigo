// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { resolveTradeLayoutMode, useIsViewportAtMost } from "./useTradeLayoutMode";

function setViewportWidth(width: number): void {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: width });
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

describe("resolveTradeLayoutMode", () => {
  it("1000px 及以下使用 compact，1001px 及以上使用 desktop", () => {
    expect(resolveTradeLayoutMode("perp", 1000)).toBe("compact");
    expect(resolveTradeLayoutMode("perp", 1001)).toBe("desktop");
  });

  it("outcome 随官方实测与 perp 同切 1000/1001（SIGLA-1387），spot 不扩大 mobile compact 范围", () => {
    expect(resolveTradeLayoutMode("outcome", 1000)).toBe("compact");
    expect(resolveTradeLayoutMode("outcome", 1001)).toBe("desktop");
    expect(resolveTradeLayoutMode("spot", 1000)).toBe("desktop");
    expect(resolveTradeLayoutMode("spot", 767)).toBe("compact");
  });
});

describe("useIsViewportAtMost", () => {
  const originalInnerWidth = window.innerWidth;

  afterEach(() => {
    setViewportWidth(originalInnerWidth);
  });

  it("随 resize 跟随 innerWidth ≤ maxWidth 翻转（SIGLA-1361 Outcomes browse 窄屏复用）", () => {
    setViewportWidth(1280);
    const { result } = renderHook(() => useIsViewportAtMost(1000));
    expect(result.current).toBe(false);

    setViewportWidth(740);
    expect(result.current).toBe(true);
  });
});
