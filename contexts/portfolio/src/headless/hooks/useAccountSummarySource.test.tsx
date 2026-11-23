// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ACTIVE_MARKET_DATA_DEMAND,
  type Address,
  type MarketDataDemand,
} from "@sigla/shared-kernel";

import type { AccountSummaryRead } from "../../application/accountSummaryRead";
import type { StakingHoldings } from "../../domain/calculators/StakingEquityCalculator";
import { useAccountSummarySource } from "./useAccountSummarySource";

/** 读、刷两个切面各自取用（用例按切面分组，与旧的两 hook 形态一一对应）。 */
function useAccountSummaryRead(user: Address | undefined, demand: MarketDataDemand) {
  return useAccountSummarySource(user, demand).read;
}
function useAccountSummaryRefresh(user: Address | undefined, demand: MarketDataDemand) {
  return useAccountSummarySource(user, demand).refresh;
}

/** `result.current` 是 getter，取出来才留得住类型收窄。 */
function expectKind<K extends AccountSummaryRead["kind"]>(
  read: AccountSummaryRead,
  kind: K,
): Extract<AccountSummaryRead, { kind: K }> {
  if (read.kind !== kind) throw new Error(`expected ${kind}, got ${read.kind}`);
  return read as Extract<AccountSummaryRead, { kind: K }>;
}

const USER = "0xabc" as Address;
const OTHER = "0xdef" as Address;

const MODE_SUMMARY = {
  kind: "unified" as const,
  portfolioValueUsdc: new BigNumber("100"),
  unifiedAccountRatio: new BigNumber("0.1"),
  unifiedAccountRiskLevel: "normal" as const,
  unrealizedPnlUsdc: new BigNumber("1"),
  perpsMaintenanceMarginUsdc: new BigNumber("2"),
  unifiedAccountLeverage: new BigNumber("0.5"),
};

const modeRefetch = vi.fn(async () => {});
const refreshInputs = vi.fn(async () => {});
const accountRefetch = vi.fn(async () => {});
const historyRefetch = vi.fn(async () => {});
const vaultsRefetch = vi.fn(async () => {});
const earnRefetch = vi.fn(async () => {});
const stakingRefetch = vi.fn(async () => {});

let modeRead = {
  summary: MODE_SUMMARY as { kind: string },
  mode: "unifiedAccount" as string | undefined,
  modeIsError: false,
  inputsIsError: false,
  refetch: modeRefetch,
  refreshInputs,
};
let account = {
  data: {
    address: USER as Address | undefined,
    equity: new BigNumber("100"),
    availableToTrade: new BigNumber("80"),
    totalMarginUsed: new BigNumber("20"),
  } as Record<string, unknown> | undefined,
  isError: false,
  isFetching: false,
  isRefetching: false,
  refetch: accountRefetch,
};
let history = {
  data: [] as unknown,
  isError: false,
  isFetching: false,
  isRefetching: false,
  refetch: historyRefetch,
};
let vaults = {
  data: [] as unknown,
  isError: false,
  refetch: vaultsRefetch,
};
let earn = {
  balanceUsdc: new BigNumber("0") as BigNumber | undefined,
  isError: false,
  refetch: earnRefetch,
};

const NO_STAKING = { delegatedHype: "0.0", undelegatedHype: "0.0", pendingWithdrawalHype: "0.0" };
let staking = {
  data: NO_STAKING as StakingHoldings | undefined,
  isError: false,
  refetch: stakingRefetch,
};

const useStakingSummarySpy = vi.fn((..._args: unknown[]) => staking);
const useVaultEquitiesSpy = vi.fn((..._args: unknown[]) => vaults);
const useSpotEarnBalanceSpy = vi.fn((..._args: unknown[]) => earn);

vi.mock("./useAccountModeSummary", () => ({ useAccountModeSummaryRead: () => modeRead }));
vi.mock("./usePortfolioHistory", () => ({ usePortfolioHistory: () => history }));
vi.mock("@sigla/perps", () => ({ useAccountSummary: () => account }));
vi.mock("@sigla/vaults", () => ({
  useVaultEquities: (...args: unknown[]) => useVaultEquitiesSpy(...args),
}));
vi.mock("@sigla/spot", () => ({
  useSpotEarnBalance: (...args: unknown[]) => useSpotEarnBalanceSpy(...args),
  useSpotUsdcValuation: () => ({
    usdcQuotedToken: (coin: string) => (coin === "HYPE" ? 1105 : undefined),
    markFor: (token: number) => (token === 1105 ? new BigNumber("40") : undefined),
  }),
}));
vi.mock("@sigla/staking", () => ({
  useStakingSummary: (...args: unknown[]) => useStakingSummarySpy(...args),
}));

function failAll() {
  modeRead = { ...modeRead, summary: { kind: "loading" }, mode: undefined, modeIsError: true };
  account = { ...account, data: undefined, isError: true };
  history = { ...history, data: undefined, isError: true };
  vaults = { ...vaults, data: undefined, isError: true };
  earn = { ...earn, balanceUsdc: undefined, isError: true };
  staking = { ...staking, data: undefined, isError: true };
}

beforeEach(() => {
  // `clearAllMocks` 只清调用记录不清实现，上一条用例设的 `mockImplementation` 会漏进下一条。
  vi.resetAllMocks();
  modeRefetch.mockResolvedValue(undefined);
  accountRefetch.mockResolvedValue(undefined);
  historyRefetch.mockResolvedValue(undefined);
  vaultsRefetch.mockResolvedValue(undefined);
  earnRefetch.mockResolvedValue(undefined);
  stakingRefetch.mockResolvedValue(undefined);
  refreshInputs.mockResolvedValue(undefined);
  useVaultEquitiesSpy.mockImplementation(() => vaults);
  useSpotEarnBalanceSpy.mockImplementation(() => earn);
  useStakingSummarySpy.mockImplementation(() => staking);
  modeRead = {
    summary: MODE_SUMMARY,
    mode: "unifiedAccount",
    modeIsError: false,
    inputsIsError: false,
    refetch: modeRefetch,
    refreshInputs,
  };
  account = {
    data: {
      address: USER,
      equity: new BigNumber("100"),
      availableToTrade: new BigNumber("80"),
      totalMarginUsed: new BigNumber("20"),
    },
    isError: false,
    isFetching: false,
    isRefetching: false,
    refetch: accountRefetch,
  };
  history = {
    data: [],
    isError: false,
    isFetching: false,
    isRefetching: false,
    refetch: historyRefetch,
  };
  vaults = { data: [], isError: false, refetch: vaultsRefetch };
  earn = { balanceUsdc: new BigNumber("0"), isError: false, refetch: earnRefetch };
  staking = { data: NO_STAKING, isError: false, refetch: stakingRefetch };
});

describe("useAccountSummaryRead", () => {
  it("接线成功时发布 ready 快照", () => {
    const { result } = renderHook(() => useAccountSummaryRead(USER, ACTIVE_MARKET_DATA_DEMAND));
    expect(result.current.kind).toBe("ready");
  });

  it("Vault 权益与 Earn Balance 两条新来源接进去了，且透传同一份 demand（SIGLA-793）", () => {
    renderHook(() => useAccountSummaryRead(USER, ACTIVE_MARKET_DATA_DEMAND));
    expect(useVaultEquitiesSpy).toHaveBeenCalledWith(USER, ACTIVE_MARKET_DATA_DEMAND);
    expect(useSpotEarnBalanceSpy).toHaveBeenCalledWith(USER, ACTIVE_MARKET_DATA_DEMAND);
  });

  it("Staking 来源接进去了（同一份 demand），按同帧 HYPE mark 计入 Total Equity（SIGLA-789）", () => {
    staking = {
      ...staking,
      data: { delegatedHype: "0.1", undelegatedHype: "0.0", pendingWithdrawalHype: "0.15" },
    };
    const { result } = renderHook(() => useAccountSummaryRead(USER, ACTIVE_MARKET_DATA_DEMAND));
    expect(useStakingSummarySpy).toHaveBeenCalledWith(USER, ACTIVE_MARKET_DATA_DEMAND);
    const read = expectKind(result.current, "ready");
    if (read.snapshot.balances.status !== "ready") throw new Error("unreachable");
    // Trading 100 + Vault 0 + Earn 0 + 0.25 HYPE × 40
    expect(read.snapshot.balances.value.totalEquityUsdc.toFixed()).toBe("110");
  });

  it("staking 来源失败 ⇒ balances unavailable（大数 Unavailable，不是少算）", () => {
    staking = { ...staking, data: undefined, isError: true };
    const { result } = renderHook(() => useAccountSummaryRead(USER, ACTIVE_MARKET_DATA_DEMAND));
    const read = expectKind(result.current, "degraded");
    expect(read.snapshot.balances).toEqual({ status: "unavailable" });
  });

  it("上一位用户的账户帧不算本次身份的快照", () => {
    account = { ...account, data: { ...account.data, address: OTHER } };
    const { result } = renderHook(() => useAccountSummaryRead(USER, ACTIVE_MARKET_DATA_DEMAND));
    // 余额切片按「还没到」处理（非失败），故整块 loading，不拿别人的钱包数字充数。
    expect(result.current).toEqual({ kind: "loading" });
  });

  it("Retry 只重取失败的来源，且重试中单飞（重复点击不二次触发）", async () => {
    failAll();
    history = { ...history, isError: false, data: [] };
    let release = () => {};
    modeRefetch.mockImplementation(
      () => new Promise<void>((resolve) => (release = () => resolve())),
    );

    const { result, rerender } = renderHook(() =>
      useAccountSummaryRead(USER, ACTIVE_MARKET_DATA_DEMAND),
    );
    act(() => expectKind(result.current, "error").retry());
    rerender();
    expect(modeRefetch).toHaveBeenCalledTimes(1);
    expect(accountRefetch).toHaveBeenCalledTimes(1);
    expect(historyRefetch).not.toHaveBeenCalled();
    expect(vaultsRefetch).toHaveBeenCalledTimes(1);
    expect(earnRefetch).toHaveBeenCalledTimes(1);
    expect(stakingRefetch).toHaveBeenCalledTimes(1);
    expect(expectKind(result.current, "error").isRetrying).toBe(true);

    act(() => expectKind(result.current, "error").retry());
    expect(modeRefetch).toHaveBeenCalledTimes(1);

    await act(async () => {
      release();
      await Promise.resolve();
    });
    expect(expectKind(result.current, "error").isRetrying).toBe(false);
  });

  it("重试再次失败后仍可再次 Retry", async () => {
    failAll();
    modeRefetch.mockRejectedValueOnce(new Error("boom"));
    const { result } = renderHook(() => useAccountSummaryRead(USER, ACTIVE_MARKET_DATA_DEMAND));

    await act(async () => {
      expectKind(result.current, "error").retry();
      await Promise.resolve();
    });
    expect(expectKind(result.current, "error").isRetrying).toBe(false);

    act(() => expectKind(result.current, "error").retry());
    expect(modeRefetch).toHaveBeenCalledTimes(2);
  });

  it("切钱包立即作废进行中的重试标记", () => {
    failAll();
    modeRefetch.mockImplementation(() => new Promise<void>(() => {}));
    const { result, rerender } = renderHook(
      ({ user }) => useAccountSummaryRead(user, ACTIVE_MARKET_DATA_DEMAND),
      {
        initialProps: { user: USER },
      },
    );
    act(() => expectKind(result.current, "error").retry());
    rerender({ user: USER });
    expect(expectKind(result.current, "error").isRetrying).toBe(true);

    rerender({ user: OTHER });
    expect(expectKind(result.current, "error").isRetrying).toBe(false);
  });

  it("重试途中模式那一路先回来，不得提前解除单飞（剩下两路还在飞）", () => {
    // 单飞令牌若把账户模式算进去，`mode` 从 undefined 翻成已定义就会让按钮重新可点，
    // 于是「一次 Retry」变成两波重取——这条就是钉那个回归的。
    failAll();
    modeRefetch.mockImplementation(() => new Promise<void>(() => {}));
    const { result, rerender } = renderHook(() =>
      useAccountSummaryRead(USER, ACTIVE_MARKET_DATA_DEMAND),
    );
    act(() => expectKind(result.current, "error").retry());
    rerender();
    expect(expectKind(result.current, "error").isRetrying).toBe(true);

    modeRead = { ...modeRead, summary: MODE_SUMMARY, mode: "unifiedAccount", modeIsError: false };
    account = { ...account, isError: true };
    rerender();
    expect(expectKind(result.current, "degraded").isRetrying).toBe(true);
  });

  it("同一闭包连点两次也只发一轮（重入守卫不靠渲染期 state）", () => {
    failAll();
    modeRefetch.mockImplementation(() => new Promise<void>(() => {}));
    const { result } = renderHook(() => useAccountSummaryRead(USER, ACTIVE_MARKET_DATA_DEMAND));
    const read = expectKind(result.current, "error");
    act(() => {
      read.retry();
      read.retry();
    });
    expect(modeRefetch).toHaveBeenCalledTimes(1);
  });
});

describe("useAccountSummarySource 单份接线（SIGLA-909）", () => {
  it("读契约与手势刷新同出一份接线：每次 render 每条来源只订阅一次", () => {
    const { result } = renderHook(() => useAccountSummarySource(USER, ACTIVE_MARKET_DATA_DEMAND));
    expect(result.current.read.kind).toBe("ready");
    expect(typeof result.current.refresh.refresh).toBe("function");
    // 旧形态是读、刷两个 hook 各接一遍：同屏双订阅，每帧两份投影。
    expect(useVaultEquitiesSpy).toHaveBeenCalledTimes(1);
    expect(useSpotEarnBalanceSpy).toHaveBeenCalledTimes(1);
    expect(useStakingSummarySpy).toHaveBeenCalledTimes(1);
  });
});

describe("useAccountSummaryRefresh（SIGLA-642 下拉刷新）", () => {
  it("一次手势刷这份快照的全部 8 条来源（SIGLA-793 Vault 权益 + Earn Balance，SIGLA-789 Staking）", async () => {
    const { result } = renderHook(() => useAccountSummaryRefresh(USER, ACTIVE_MARKET_DATA_DEMAND));

    await act(async () => {
      await result.current.refresh();
    });

    expect(refreshInputs).toHaveBeenCalledTimes(1);
    expect(accountRefetch).toHaveBeenCalledTimes(1);
    expect(historyRefetch).toHaveBeenCalledTimes(1);
    expect(vaultsRefetch).toHaveBeenCalledTimes(1);
    expect(earnRefetch).toHaveBeenCalledTimes(1);
    expect(stakingRefetch).toHaveBeenCalledTimes(1);
  });

  it("定向 Retry 的那条通道不被手势顶替：refetch（只打失败来源）没被调用", async () => {
    const { result } = renderHook(() => useAccountSummaryRefresh(USER, ACTIVE_MARKET_DATA_DEMAND));

    await act(async () => {
      await result.current.refresh();
    });

    expect(modeRefetch).not.toHaveBeenCalled();
  });

  it("转圈跟着这一发手势的生命周期走，落地才停——不看单条 query 的重取标记", async () => {
    let release = () => {};
    refreshInputs.mockImplementation(
      () => new Promise<void>((resolve) => (release = () => resolve())),
    );
    const { result } = renderHook(() => useAccountSummaryRefresh(USER, ACTIVE_MARKET_DATA_DEMAND));

    await act(async () => {
      void result.current.refresh();
    });
    expect(result.current.isRefreshing).toBe(true);

    await act(async () => {
      release();
    });
    expect(result.current.isRefreshing).toBe(false);
  });

  it("没有手势时不转圈——后台轮询（账户 5s / spot 60s）不该把圈点亮", () => {
    const { result } = renderHook(() => useAccountSummaryRefresh(USER, ACTIVE_MARKET_DATA_DEMAND));

    expect(result.current.isRefreshing).toBe(false);
  });

  it("单飞：上一发手势还没落地时再拉是 no-op，一条请求都不重发", async () => {
    let release = () => {};
    refreshInputs.mockImplementation(
      () => new Promise<void>((resolve) => (release = () => resolve())),
    );
    const { result } = renderHook(() => useAccountSummaryRefresh(USER, ACTIVE_MARKET_DATA_DEMAND));

    await act(async () => {
      void result.current.refresh();
      void result.current.refresh();
    });

    expect(refreshInputs).toHaveBeenCalledTimes(1);
    expect(accountRefetch).toHaveBeenCalledTimes(1);
    await act(async () => {
      release();
    });
  });
});
