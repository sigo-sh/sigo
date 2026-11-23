// @vitest-environment jsdom
import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readLastTradeMarket } from "@/platform/routing/lastTradeMarket";

import { useRememberTradeMarket } from "./useRememberTradeMarket";

const mocks = vi.hoisted(() => ({ splat: "ETH" }));

vi.mock("@tanstack/react-router", () => ({
  getRouteApi: () => ({ useParams: () => ({ _splat: mocks.splat }) }),
}));

describe("useRememberTradeMarket —— 只记已解析且与 URL 对齐的合法市场（SIGLA-1089）", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(cleanup);

  it("市场已解析且与 URL 一致 → 记下（spot `BASE/QUOTE` 逐字）", () => {
    mocks.splat = "PURR/USDC";
    renderHook(() => {
      useRememberTradeMarket("PURR/USDC");
    });
    expect(readLastTradeMarket()).toBe("PURR/USDC");
  });

  it("非法 coin 解析中（resolved=undefined）→ 不记；自愈到 ETH 后记 ETH", () => {
    window.localStorage.setItem("sigla.lastTradeMarket", "BTC");
    mocks.splat = "NOTACOIN";
    const { rerender } = renderHook(
      ({ resolved }) => {
        useRememberTradeMarket(resolved);
      },
      { initialProps: { resolved: undefined as string | undefined } },
    );
    expect(readLastTradeMarket()).toBe("BTC");

    mocks.splat = "ETH";
    rerender({ resolved: "ETH" });
    expect(readLastTradeMarket()).toBe("ETH");
  });

  it("store 仍是上一个市场（与 URL 未对齐）→ 不记", () => {
    mocks.splat = "PURR/USDC";
    renderHook(() => {
      useRememberTradeMarket("HYPE/USDC");
    });
    expect(readLastTradeMarket()).toBe("ETH");
    expect(window.localStorage.getItem("sigla.lastTradeMarket")).toBeNull();
  });
});
