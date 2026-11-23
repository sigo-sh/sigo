// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND, type Address } from "@sigla/shared-kernel";

import { usePortfolioOverview } from "./usePortfolioOverview";

const FIRST_USER = "0x1111111111111111111111111111111111111111" as Address;
const SECOND_USER = "0x2222222222222222222222222222222222222222" as Address;

let accountMode = "unifiedAccount";
let modeIsLoading = false;
let modeIsError = false;
let perpsIsLoading = false;
let perpsIsError = false;
let perpsAddress = FIRST_USER;
let perpsAccountValue = new BigNumber("581.004216");
let spotIsLoading = false;
let spotIsError = false;
let spotBalances = [
  { coin: "USDC", token: 0, total: new BigNumber("938.62836119") },
  { coin: "OTHER", token: 1, total: new BigNumber("18.519150561888") },
];
let vaultIsLoading = false;
let vaultIsError = false;
let vaultEquities = [{ equityUsd: "7.25" }];
let earnIsLoading = false;
let earnIsError = false;
let earnBalance = new BigNumber("10.00569891");
const EMPTY_STAKING = {
  delegatedHype: "0.0",
  undelegatedHype: "0.0",
  pendingWithdrawalHype: "0.0",
};
let stakingIsLoading = false;
let stakingIsError = false;
let stakingSummary = EMPTY_STAKING;
let hypeMark: BigNumber | undefined = new BigNumber("40");

const refetch = vi.fn();
const stakingRefetch = vi.fn();

vi.mock("@sigla/account", () => ({
  useAccountMode: () => ({
    data: modeIsLoading || modeIsError ? undefined : accountMode,
    isLoading: modeIsLoading,
    isError: modeIsError,
    refetch,
  }),
}));

vi.mock("@sigla/perps", () => ({
  useAccountSummary: () => ({
    data:
      perpsIsLoading || perpsIsError
        ? undefined
        : { address: perpsAddress, accountValue: perpsAccountValue },
    isLoading: perpsIsLoading,
    isError: perpsIsError,
    refetch,
  }),
}));

vi.mock("@sigla/spot", () => ({
  useSpotBalanceList: () => ({
    balances: spotBalances,
    isLoading: spotIsLoading,
    isError: spotIsError,
  }),
  useSpotMarkPx: () => () => "1",
  useSpotUsdcValuation: () => ({
    usdcQuotedToken: (coin: string) => (coin === "HYPE" ? 1105 : undefined),
    markFor: (token: number) => (token === 1105 ? hypeMark : undefined),
  }),
  useRefreshSpotAccount: () => refetch,
  useSpotEarnBalance: () => ({
    balanceUsdc: earnIsLoading || earnIsError ? undefined : earnBalance,
    isLoading: earnIsLoading,
    isError: earnIsError,
    refetch,
  }),
}));

vi.mock("@sigla/vaults", () => ({
  useVaultEquities: () => ({
    data: vaultIsLoading || vaultIsError ? undefined : vaultEquities,
    isLoading: vaultIsLoading,
    isError: vaultIsError,
    refetch,
  }),
}));

vi.mock("@sigla/staking", () => ({
  useStakingSummary: () => ({
    data: stakingIsLoading || stakingIsError ? undefined : stakingSummary,
    isLoading: stakingIsLoading,
    isError: stakingIsError,
    refetch: stakingRefetch,
  }),
}));

describe("usePortfolioOverview", () => {
  afterEach(() => {
    accountMode = "unifiedAccount";
    modeIsLoading = false;
    modeIsError = false;
    perpsIsLoading = false;
    perpsIsError = false;
    perpsAddress = FIRST_USER;
    perpsAccountValue = new BigNumber("581.004216");
    spotIsLoading = false;
    spotIsError = false;
    spotBalances = [
      { coin: "USDC", token: 0, total: new BigNumber("938.62836119") },
      { coin: "OTHER", token: 1, total: new BigNumber("18.519150561888") },
    ];
    vaultIsLoading = false;
    vaultIsError = false;
    vaultEquities = [{ equityUsd: "7.25" }];
    earnIsLoading = false;
    earnIsError = false;
    earnBalance = new BigNumber("10.00569891");
    stakingIsLoading = false;
    stakingIsError = false;
    stakingSummary = EMPTY_STAKING;
    hypeMark = new BigNumber("40");
    refetch.mockClear();
    stakingRefetch.mockClear();
  });

  it("Unified 消费 Spot/unified 余额一次，不加 Perps account value", () => {
    const { result } = renderHook(() =>
      usePortfolioOverview(FIRST_USER, ACTIVE_MARKET_DATA_DEMAND),
    );

    expect(result.current.overview.tradingEquityUsdc).toBe("957.147511751888");
    expect(result.current.overview.totalEquityUsdc).toBe("974.403210661888");
    expect(result.current.isError).toBe(false);
  });

  it("Manual 消费 `accountValue` 而不是 Unified equity 别名", () => {
    accountMode = "disabled";
    perpsAccountValue = new BigNumber("33.581719");
    const { result } = renderHook(() =>
      usePortfolioOverview(FIRST_USER, ACTIVE_MARKET_DATA_DEMAND),
    );

    expect(result.current.overview.tradingEquityUsdc).toBe("990.729230751888");
    expect(result.current.overview.totalEquityUsdc).toBe("1007.984929661888");
  });

  it("切换 read identity 或账户模式时不发布新旧切片混合的 Total Equity", () => {
    const { result, rerender } = renderHook(
      ({ user }) => usePortfolioOverview(user, ACTIVE_MARKET_DATA_DEMAND),
      {
        initialProps: { user: FIRST_USER },
      },
    );
    expect(result.current.overview.totalEquityUsdc).toBe("974.403210661888");

    modeIsLoading = true;
    spotIsLoading = true;
    rerender({ user: SECOND_USER });
    expect(result.current.isLoading).toBe(true);
    expect(result.current.overview.totalEquityUsdc).toBeUndefined();

    modeIsLoading = false;
    spotIsLoading = false;
    accountMode = "disabled";
    perpsAddress = SECOND_USER;
    perpsAccountValue = new BigNumber("5");
    spotBalances = [{ coin: "USDC", token: 0, total: new BigNumber("40") }];
    vaultEquities = [];
    earnBalance = new BigNumber(0);
    rerender({ user: SECOND_USER });
    expect(result.current.overview.totalEquityUsdc).toBe("45");
  });

  it("Unified 下不相关的 Perps 失败不阻断 Total Equity", () => {
    perpsIsError = true;
    const { result } = renderHook(() =>
      usePortfolioOverview(FIRST_USER, ACTIVE_MARKET_DATA_DEMAND),
    );

    expect(result.current.isError).toBe(false);
    expect(result.current.overview.totalEquityUsdc).toBe("974.403210661888");
  });

  it("Manual 下 Perps 失败使 Trading/Total Equity 保持 unknown", () => {
    accountMode = "disabled";
    perpsIsError = true;
    const { result } = renderHook(() =>
      usePortfolioOverview(FIRST_USER, ACTIVE_MARKET_DATA_DEMAND),
    );

    expect(result.current.isError).toBe(true);
    expect(result.current.overview.tradingEquityUsdc).toBeUndefined();
    expect(result.current.overview.totalEquityUsdc).toBeUndefined();
    expect(result.current.overview.earnBalanceUsdc).toBe("10.00569891");
  });

  it("Staking（委托 + 未委托 + 待提取）按 HYPE mark 估值计入 Total Equity（ADR-0170）", () => {
    stakingSummary = {
      delegatedHype: "0.1",
      undelegatedHype: "0.05",
      pendingWithdrawalHype: "0.05",
    };
    const { result } = renderHook(() =>
      usePortfolioOverview(FIRST_USER, ACTIVE_MARKET_DATA_DEMAND),
    );

    expect(result.current.overview.stakingEquityUsdc).toBe("8");
    expect(result.current.overview.totalEquityUsdc).toBe("982.403210661888");
  });

  it("staking 来源失败：Total Equity unknown + isError，不当零少算", () => {
    stakingIsError = true;
    const { result } = renderHook(() =>
      usePortfolioOverview(FIRST_USER, ACTIVE_MARKET_DATA_DEMAND),
    );

    expect(result.current.isError).toBe(true);
    expect(result.current.overview.totalEquityUsdc).toBeUndefined();
    expect(result.current.overview.tradingEquityUsdc).toBe("957.147511751888");
  });

  it("staking 来源在路上：isLoading，Total Equity 未出", () => {
    stakingIsLoading = true;
    const { result } = renderHook(() =>
      usePortfolioOverview(FIRST_USER, ACTIVE_MARKET_DATA_DEMAND),
    );

    expect(result.current.isLoading).toBe(true);
    expect(result.current.overview.totalEquityUsdc).toBeUndefined();
  });

  it("下拉刷新覆盖 staking 来源", () => {
    const { result } = renderHook(() =>
      usePortfolioOverview(FIRST_USER, ACTIVE_MARKET_DATA_DEMAND),
    );

    act(() => {
      result.current.refetch();
    });
    expect(stakingRefetch).toHaveBeenCalledTimes(1);
  });

  it("下拉刷新在飞态由手势生命周期驱动，不是自持计时器（SIGLA-782）", async () => {
    // 来源共用同一个 mock，每次调用各自的 resolve 都要留着——只存最后一个会让前几路的
    // Promise 永久 pending，`Promise.allSettled` 就永远等不完。
    const resolvers: Array<() => void> = [];
    refetch.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolvers.push(resolve);
        }),
    );
    stakingRefetch.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolvers.push(resolve);
        }),
    );

    const { result } = renderHook(() =>
      usePortfolioOverview(FIRST_USER, ACTIVE_MARKET_DATA_DEMAND),
    );
    expect(result.current.isRefreshing).toBe(false);

    act(() => {
      result.current.refetch();
    });
    expect(result.current.isRefreshing).toBe(true);

    await act(async () => {
      resolvers.forEach((resolve) => resolve());
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(result.current.isRefreshing).toBe(false);
  });
});
