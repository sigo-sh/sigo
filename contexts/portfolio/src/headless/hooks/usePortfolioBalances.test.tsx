// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND, type Address } from "@sigla/shared-kernel";
import { SpotBalance } from "@sigla/spot/testing";

import { usePortfolioBalances } from "./usePortfolioBalances";

const USER = "0x7fea6971eb1663623690edbb779a05dd9440d824" as Address;

// PNL 留空装配（账户模式 / dex 保证金 / borrow-lend）另有专项覆盖；本文件只关心余额行投影。
vi.mock("./useSpotPnlBlankContext", () => ({
  useSpotPnlBlankContext: () => ({
    unifiedBalance: false,
    portfolioMargin: false,
    dexCollateralTokens: new Set(),
    borrowLendTokens: new Set(),
  }),
}));

const spotHolder = vi.hoisted(() => ({
  balances: [] as ReadonlyArray<unknown>,
  isLoading: false,
  isError: false,
  accountFreshness: "fresh" as "fresh" | "stale" | "lost",
  ctxsFreshness: "fresh" as "fresh" | "stale" | "lost",
  markPx: new Map<number, string>(),
}));

vi.mock("@sigla/spot", () => {
  return {
    useSpotBalanceList: () => ({
      balances: spotHolder.balances,
      isLoading: spotHolder.isLoading,
      isError: spotHolder.isError,
      freshness: spotHolder.accountFreshness,
    }),
    useSpotAssetCtxsFreshness: () => spotHolder.ctxsFreshness,
    useSpotBalanceMarkPx: () => (balance: { readonly token: number }) =>
      spotHolder.markPx.get(balance.token) ?? null,
    useSpotTokenDirectory: () => ({
      tokenFor: (token: number) => ({ tokenId: `0x${String(token)}`, weiDecimals: 8 }),
    }),
  };
});

beforeEach(() => {
  spotHolder.balances = [
    new SpotBalance({ coin: "USDC", token: 0, total: "100", hold: "0", entryNtl: "0" }),
    new SpotBalance({ coin: "HYPE", token: 150, total: "2", hold: "0", entryNtl: "50" }),
  ];
  spotHolder.isLoading = false;
  spotHolder.isError = false;
  spotHolder.accountFreshness = "fresh";
  spotHolder.ctxsFreshness = "fresh";
  spotHolder.markPx = new Map([[150, "30"]]);
});

describe("usePortfolioBalances（SIGLA-1075 窄读口）", () => {
  it("来源内容不变时重渲交回同一份余额表", () => {
    const { result, rerender } = renderHook(() =>
      usePortfolioBalances(USER, ACTIVE_MARKET_DATA_DEMAND),
    );
    const first = result.current.balances;
    expect(first.map((row) => [row.coin, row.value])).toEqual([
      ["USDC", "$100.00"],
      ["HYPE", "$60.00"],
    ]);

    rerender();

    expect(result.current.balances).toBe(first);
  });

  it("持仓价变了：只换变的那行，其余行引用不变", () => {
    const { result, rerender } = renderHook(() =>
      usePortfolioBalances(USER, ACTIVE_MARKET_DATA_DEMAND),
    );
    const [usdc, hype] = result.current.balances;

    spotHolder.markPx = new Map([[150, "31"]]);
    rerender();

    expect(result.current.balances[0]).toBe(usdc);
    expect(result.current.balances[1]).not.toBe(hype);
    expect(result.current.balances[1]?.value).toBe("$62.00");
  });

  it("读状态只看 spot 账户帧；未登录为 ready + 零行", () => {
    spotHolder.isLoading = true;
    expect(
      renderHook(() => usePortfolioBalances(USER, ACTIVE_MARKET_DATA_DEMAND)).result.current.status,
    ).toBe("loading");

    spotHolder.isLoading = false;
    spotHolder.isError = true;
    expect(
      renderHook(() => usePortfolioBalances(USER, ACTIVE_MARKET_DATA_DEMAND)).result.current.status,
    ).toBe("error");

    const guest = renderHook(() => usePortfolioBalances(undefined, ACTIVE_MARKET_DATA_DEMAND));
    expect(guest.result.current).toEqual({ balances: [], status: "ready", freshness: "fresh" });
  });
});

describe("usePortfolioBalances.freshness（SIG-182，ADR-0324）", () => {
  const read = (user: Address | undefined) =>
    renderHook(() => usePortfolioBalances(user, ACTIVE_MARKET_DATA_DEMAND)).result.current
      .freshness;

  it("数量流（spotState）与估值流（spotAssetCtxs）取最差态：lost > stale > fresh", () => {
    expect(read(USER)).toBe("fresh");
    spotHolder.accountFreshness = "stale";
    expect(read(USER)).toBe("stale");
    spotHolder.accountFreshness = "fresh";
    spotHolder.ctxsFreshness = "stale";
    expect(read(USER)).toBe("stale");
    spotHolder.accountFreshness = "lost";
    expect(read(USER)).toBe("lost");
  });

  it("无地址时恒 fresh（没有数据可陈旧）", () => {
    spotHolder.accountFreshness = "lost";
    spotHolder.ctxsFreshness = "lost";
    expect(read(undefined)).toBe("fresh");
  });
});
