// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import { useAccountMode } from "@sigla/account";
import { ACTIVE_MARKET_DATA_DEMAND, asAddress } from "@sigla/shared-kernel";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { useMarginAddLimit } from "./useMarginAddLimit";
import { usePerpsAccountRisk } from "./usePerpsAccountRisk";

vi.mock("@sigla/account", async () => {
  const actual = await vi.importActual<typeof import("@sigla/account")>("@sigla/account");
  return { ...actual, useAccountMode: vi.fn() };
});
vi.mock("./usePerpsAccountRisk", () => ({ usePerpsAccountRisk: vi.fn() }));

const address = asAddress("0x1111111111111111111111111111111111111111");
const mainMarket = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 5,
  onlyIsolated: false,
  isDelisted: false,
});
const hip3Market = new PerpMarket({
  coin: "xyz:NVDA",
  assetIndex: 100000,
  szDecimals: 2,
  maxLeverage: 10,
  onlyIsolated: false,
  isDelisted: false,
  perpDex: "xyz",
});

function mockAccountMode(data: unknown, isLoading = false) {
  vi.mocked(useAccountMode).mockReturnValue({
    data,
    isLoading,
  } as unknown as ReturnType<typeof useAccountMode>);
}

function mockRisk(data: unknown, isLoading = false) {
  vi.mocked(usePerpsAccountRisk).mockReturnValue({
    data,
    isLoading,
    isError: false,
    refetch: vi.fn(),
  } as unknown as ReturnType<typeof usePerpsAccountRisk>);
}

describe("useMarginAddLimit", () => {
  it("主 DEX 市场 + unified 账户 → spot 余额分支（collateralAvailable）", () => {
    mockAccountMode("unifiedAccount");
    mockRisk([{ dex: "", collateralToken: 0, withdrawable: new BigNumber("10") }]);
    const { result } = renderHook(() =>
      useMarginAddLimit({
        user: address,
        market: mainMarket,
        demand: ACTIVE_MARKET_DATA_DEMAND,
        collateralAvailable: new BigNumber("528.1586"),
      }),
    );
    expect(result.current.maxAddable?.toFixed()).toBe("528.15");
  });

  it("HIP-3 市场 + standard 账户 → 该 dex 自己的 withdrawable，不是主 DEX 的", () => {
    mockAccountMode("disabled");
    mockRisk([
      { dex: "", collateralToken: 0, withdrawable: new BigNumber("999") },
      { dex: "xyz", collateralToken: 0, withdrawable: new BigNumber("42.5") },
    ]);
    const { result } = renderHook(() =>
      useMarginAddLimit({
        user: address,
        market: hip3Market,
        demand: ACTIVE_MARKET_DATA_DEMAND,
        collateralAvailable: new BigNumber("0"),
      }),
    );
    expect(result.current.maxAddable?.toFixed()).toBe("42.5");
  });

  it("该 dex 的 collateralToken 未知（名单不完整）→ undefined", () => {
    mockAccountMode("unifiedAccount");
    mockRisk([{ dex: "", collateralToken: undefined, withdrawable: new BigNumber("10") }]);
    const { result } = renderHook(() =>
      useMarginAddLimit({
        user: address,
        market: mainMarket,
        demand: ACTIVE_MARKET_DATA_DEMAND,
        collateralAvailable: new BigNumber("5"),
      }),
    );
    expect(result.current.maxAddable).toBeUndefined();
  });

  it("abstraction 或风险帧未到 → undefined（不得猜）", () => {
    mockAccountMode(undefined, true);
    mockRisk(undefined, true);
    const { result } = renderHook(() =>
      useMarginAddLimit({
        user: address,
        market: mainMarket,
        demand: ACTIVE_MARKET_DATA_DEMAND,
        collateralAvailable: new BigNumber("5"),
      }),
    );
    expect(result.current.maxAddable).toBeUndefined();
    expect(result.current.isLoading).toBe(true);
  });

  it("market 为 undefined（弹窗未开）→ undefined，不崩", () => {
    mockAccountMode("unifiedAccount");
    mockRisk([{ dex: "", collateralToken: 0, withdrawable: new BigNumber("10") }]);
    const { result } = renderHook(() =>
      useMarginAddLimit({
        user: address,
        market: undefined,
        demand: ACTIVE_MARKET_DATA_DEMAND,
        collateralAvailable: new BigNumber("5"),
      }),
    );
    expect(result.current.maxAddable).toBeUndefined();
  });
});
