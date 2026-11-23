// @vitest-environment jsdom
// Trade Aggregate 的**接线**证据（SIGLA-517）。
//
// 🔒 为什么非要这条测试：票面 AC 写的是「Aggregate 必须真的改变 fills 读取，而不是仅改展示」。
// 设备上的 Maestro flow 只能证明「切换开关后这张表还能解析到终态」——参数被谁弄丢了，
// flow 照样全绿。真正要钉的是这条链路：
//
//   preferences.tables.tradeHistory.aggregate
//     → useAccountActivity(options.aggregateFills)
//       → useUserFills / useSpotUserFills / useOutcomeUserFills 的**第二个实参**
//         → HL `aggregateByTime`（三个 context 的 query key 都带它，故它一变就是另一次取数）
//
// 断言落在「mock 收到的实参」上，而不是渲染结果上：这里要证的正是「标志到达了查询」。
//
// 变异验证（三条腿各做过一次，全部红）：把 `useUserFills` / `useSpotUserFills` /
// `useOutcomeUserFills` 任意一处的第二个实参硬编码成 `false`，本文件 4 条里就红 3 条。
// 也就是说这条测试真的钉在实参上，不是恒绿的摆设——摘掉任何一条腿都会被抓住。
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ACTIVE_MARKET_DATA_DEMAND, type Address } from "@sigla/shared-kernel";

import { useAccountActivity, type AccountActivityOptions } from "./useAccountActivity";

const USER = "0x1111111111111111111111111111111111111111" as Address;

const fillsSpies = vi.hoisted(() => ({
  perp: vi.fn(),
  spot: vi.fn(),
  outcome: vi.fn(),
}));

// 逐来源的 refetch 间谍 + perps 两条 query 的在飞标记：下拉刷新要证的是「哪几条被打了」
// 与「在飞时不再打」，共享一个 refetch 桩证不出来。
const refetchSpies = vi.hoisted(() => ({
  perpHistory: vi.fn(async () => undefined as unknown),
  spotHistory: vi.fn(async () => undefined as unknown),
  outcomeHistory: vi.fn(async () => undefined as unknown),
  perpFills: vi.fn(async () => undefined as unknown),
  spotFills: vi.fn(async () => undefined as unknown),
  outcomeFills: vi.fn(async () => undefined as unknown),
  funding: vi.fn(async () => undefined as unknown),
}));
const queryFlags = vi.hoisted(() => ({ historyPending: false }));

const emptyQuery = {
  data: [],
  isLoading: false,
  isError: false,
  refetch: vi.fn(async () => undefined as unknown),
};
const emptyPublishedRead = {
  data: [],
  isLoading: false,
  hasSnapshot: true,
  isError: false,
  refetch: vi.fn(async () => undefined as unknown),
};
const emptyMarketsRead = {
  markets: [],
  isLoading: false,
  isError: false,
  isReady: true,
  refetch: vi.fn(async () => undefined as unknown),
};

// 全 DEX 市场读 / perp 成交数据（SIGLA-1313）：默认空，HIP-3 join 用例覆盖后在 afterEach 还原。
function defaultMarketsRead() {
  return {
    markets: [] as ReadonlyArray<unknown>,
    isLoading: false,
    isError: false,
    isReady: true,
    refetch: async () => undefined as unknown,
  };
}
const allPerpMarketsMock = vi.hoisted(() => vi.fn(defaultMarketsRead));
const perpFillsMock = vi.hoisted(() => vi.fn((): ReadonlyArray<unknown> => []));
// perps 挂单 query（SIGLA-1229）：默认「有快照的空列表」，各用例覆盖成 pending / error。
const openOrdersMock = vi.hoisted(() =>
  vi.fn(() => ({
    data: [] as ReadonlyArray<unknown> | undefined,
    isLoading: false,
    isError: false,
    refetch: async () => undefined as unknown,
  })),
);

vi.mock("@sigla/perps", () => ({
  useActiveCoin: () => undefined,
  useAllPerpMarkets: allPerpMarketsMock,
  useFundingHistory: () => ({ ...emptyQuery, refetch: refetchSpies.funding }),
  useOpenOrders: () => openOrdersMock(),
  useOrderHistory: () => ({ ...emptyQuery, refetch: refetchSpies.perpHistory }),
  useUserFills: (address: unknown, demand: unknown, aggregateByTime: unknown) => {
    fillsSpies.perp(address, demand, aggregateByTime);
    return {
      data: perpFillsMock(),
      isLoading: false,
      isError: false,
      refetch: refetchSpies.perpFills,
    };
  },
}));

vi.mock("@sigla/spot", () => ({
  useActiveSpotMarket: () => undefined,
  useSpotMarkets: () => emptyMarketsRead,
  useSpotOpenOrders: () => [],
  useSpotOrderHistory: () => ({ ...emptyPublishedRead, refetch: refetchSpies.spotHistory }),
  useSpotUserFills: (address: unknown, demand: unknown, aggregateByTime: unknown) => {
    fillsSpies.spot(address, demand, aggregateByTime);
    return { ...emptyPublishedRead, refetch: refetchSpies.spotFills };
  },
}));

vi.mock("@sigla/outcome", () => ({
  useSettledOutcomeMarkets: () => ({ markets: [], isLoading: false }),
  useActiveOutcomeCoin: () => undefined,
  useOutcomeOpenOrders: () => emptyQuery,
  useOutcomeOrderHistory: () => ({ ...emptyPublishedRead, refetch: refetchSpies.outcomeHistory }),
  useOutcomeCatalog: () => ({ ...emptyMarketsRead }),
  useOutcomeUserFills: (address: unknown, demand: unknown, aggregateByTime: unknown) => {
    fillsSpies.outcome(address, demand, aggregateByTime);
    return { ...emptyPublishedRead, refetch: refetchSpies.outcomeFills };
  },
}));

function options(overrides: Partial<AccountActivityOptions> = {}): AccountActivityOptions {
  return {
    surface: "perp",
    screenDemand: ACTIVE_MARKET_DATA_DEMAND,
    aggregateFills: false,
    demand: { orderHistory: false, tradeHistory: true, fundingHistory: false },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  queryFlags.historyPending = false;
  refetchSpies.perpHistory.mockImplementation(async () =>
    queryFlags.historyPending ? new Promise(() => undefined) : undefined,
  );
});

describe("Trade Aggregate 到达 fills 查询（SIGLA-517）", () => {
  it("关着时三个来源都收到 aggregateByTime = false", () => {
    renderHook(() => useAccountActivity(USER, options({ aggregateFills: false })));

    expect(fillsSpies.perp).toHaveBeenCalledWith(USER, ACTIVE_MARKET_DATA_DEMAND, false);
    expect(fillsSpies.spot).toHaveBeenCalledWith(USER, ACTIVE_MARKET_DATA_DEMAND, false);
    expect(fillsSpies.outcome).toHaveBeenCalledWith(USER, ACTIVE_MARKET_DATA_DEMAND, false);
  });

  it("打开时三个来源都收到 aggregateByTime = true——这才叫「真的改变了读取」", () => {
    renderHook(() => useAccountActivity(USER, options({ aggregateFills: true })));

    expect(fillsSpies.perp).toHaveBeenCalledWith(USER, ACTIVE_MARKET_DATA_DEMAND, true);
    expect(fillsSpies.spot).toHaveBeenCalledWith(USER, ACTIVE_MARKET_DATA_DEMAND, true);
    expect(fillsSpies.outcome).toHaveBeenCalledWith(USER, ACTIVE_MARKET_DATA_DEMAND, true);
  });

  it("同一次挂载里三个来源拿到的是同一个值，不会只改一半", () => {
    renderHook(() => useAccountActivity(USER, options({ aggregateFills: true })));

    const flags = [fillsSpies.perp, fillsSpies.spot, fillsSpies.outcome].map(
      (spy) => spy.mock.calls.at(-1)?.[2],
    );

    expect(new Set(flags)).toEqual(new Set([true]));
  });

  it("聚合开着但没人要成交表时不发身份——聚合是另一条 query key，白发一次就是白花预算", () => {
    // `fillsAddress` 的那条 gate：`aggregateFills && !demand.tradeHistory` 时传 undefined。
    renderHook(() =>
      useAccountActivity(
        USER,
        options({
          aggregateFills: true,
          demand: { orderHistory: false, tradeHistory: false, fundingHistory: false },
        }),
      ),
    );

    expect(fillsSpies.perp).toHaveBeenCalledWith(undefined, ACTIVE_MARKET_DATA_DEMAND, true);
    expect(fillsSpies.spot).toHaveBeenCalledWith(undefined, ACTIVE_MARKET_DATA_DEMAND, true);
    expect(fillsSpies.outcome).toHaveBeenCalledWith(undefined, ACTIVE_MARKET_DATA_DEMAND, true);
  });
});

describe("逐表下拉刷新通道（SIGLA-642）", () => {
  const ORDERS_DEMAND = { orderHistory: true, tradeHistory: false, fundingHistory: false };

  it("orders 表的手势刷该表三条来源，且不扇出到别的表", async () => {
    const { result } = renderHook(() =>
      useAccountActivity(USER, options({ demand: ORDERS_DEMAND })),
    );

    await result.current.refreshOrderHistory();

    expect(refetchSpies.perpHistory).toHaveBeenCalledTimes(1);
    expect(refetchSpies.spotHistory).toHaveBeenCalledTimes(1);
    expect(refetchSpies.outcomeHistory).toHaveBeenCalledTimes(1);
    // 🔒 「扇出到全部账户活动来源」是 CONTEXT.md 的 Avoid：成交与资金费不该被这一拉带上。
    expect(refetchSpies.perpFills).not.toHaveBeenCalled();
    expect(refetchSpies.funding).not.toHaveBeenCalled();
  });

  it("trades 表的手势刷成交三条来源（聚合模式下三条都是权威），不碰订单历史", async () => {
    const { result } = renderHook(() =>
      useAccountActivity(USER, options({ aggregateFills: true })),
    );

    await result.current.refreshTradeHistory();

    expect(refetchSpies.perpFills).toHaveBeenCalledTimes(1);
    expect(refetchSpies.spotFills).toHaveBeenCalledTimes(1);
    expect(refetchSpies.outcomeFills).toHaveBeenCalledTimes(1);
    expect(refetchSpies.perpHistory).not.toHaveBeenCalled();
    expect(refetchSpies.funding).not.toHaveBeenCalled();
  });

  it("非聚合模式下 spot / outcome 的成交没有 query 在跑 ⇒ 手势只打 perps 那条", async () => {
    const { result } = renderHook(() =>
      useAccountActivity(USER, options({ aggregateFills: false })),
    );

    await result.current.refreshTradeHistory();

    expect(refetchSpies.perpFills).toHaveBeenCalledTimes(1);
    expect(refetchSpies.spotFills).not.toHaveBeenCalled();
    expect(refetchSpies.outcomeFills).not.toHaveBeenCalled();
  });

  it("单飞：上一发手势还没落地时再拉是 no-op，来源不被重复打", async () => {
    queryFlags.historyPending = true;
    const { result } = renderHook(() =>
      useAccountActivity(USER, options({ demand: ORDERS_DEMAND })),
    );

    await act(async () => {
      void result.current.refreshOrderHistory();
      void result.current.refreshOrderHistory();
    });

    expect(refetchSpies.perpHistory).toHaveBeenCalledTimes(1);
    expect(refetchSpies.spotHistory).toHaveBeenCalledTimes(1);
  });

  it("转圈跟着手势生命周期，两张表各说各的——一张在刷不带亮另一张", async () => {
    queryFlags.historyPending = true;
    const { result } = renderHook(() =>
      useAccountActivity(USER, options({ demand: ORDERS_DEMAND })),
    );

    await act(async () => {
      void result.current.refreshOrderHistory();
    });

    expect(result.current.isRefreshingOrderHistory).toBe(true);
    expect(result.current.isRefreshingTradeHistory).toBe(false);
  });

  it("没有手势时两张表都不转圈——后台轮询不该把圈点亮", () => {
    const { result } = renderHook(() =>
      useAccountActivity(USER, options({ demand: ORDERS_DEMAND })),
    );

    expect(result.current.isRefreshingOrderHistory).toBe(false);
    expect(result.current.isRefreshingTradeHistory).toBe(false);
  });
});

describe("HIP-3 join 用全 DEX 市场集合，不按主 DEX 子集丢记录（SIGLA-1313）", () => {
  afterEach(() => {
    allPerpMarketsMock.mockReset();
    allPerpMarketsMock.mockImplementation(defaultMarketsRead);
    perpFillsMock.mockReset();
    perpFillsMock.mockImplementation(() => []);
  });

  it("主 DEX ETH 与 HIP-3 xyz:ETH 各自 join 到自己的市场，互不串台，且 xyz:ETH 不被丢弃", () => {
    allPerpMarketsMock.mockReturnValue({
      markets: [
        { coin: "ETH", displayName: "ETH-USDC", filterLabel: "ETH" },
        { coin: "xyz:ETH", displayName: "xyz:ETH-USDC", filterLabel: "ETH (xyz)" },
      ],
      isLoading: false,
      isError: false,
      isReady: true,
      refetch: async () => undefined,
    });
    perpFillsMock.mockReturnValue([
      { coin: "ETH", side: "buy", role: "taker", timestamp: 100 },
      { coin: "xyz:ETH", side: "sell", role: "maker", timestamp: 200 },
    ]);

    const { result } = renderHook(() =>
      useAccountActivity(USER, options({ aggregateFills: false })),
    );

    expect(result.current.fills).toHaveLength(2);
    const marketCoins = result.current.fills.map((row) =>
      row.type === "perps" ? row.market.coin : undefined,
    );
    expect(new Set(marketCoins)).toEqual(new Set(["ETH", "xyz:ETH"]));
  });
});

describe("挂单读状态 openOrdersRead（SIGLA-1229）", () => {
  afterEach(() => {
    openOrdersMock.mockReset();
    openOrdersMock.mockImplementation(() => ({
      data: [],
      isLoading: false,
      isError: false,
      refetch: async () => undefined as unknown,
    }));
  });

  it("perps 挂单有快照：ready，零行是真实空态", () => {
    const { result } = renderHook(() => useAccountActivity(USER, options()));
    expect(result.current.openOrdersRead).toEqual({ kind: "ready", rows: [] });
  });

  it("无快照且未失败：loading", () => {
    openOrdersMock.mockImplementation(() => ({
      data: undefined,
      isLoading: true,
      isError: false,
      refetch: async () => undefined as unknown,
    }));
    const { result } = renderHook(() => useAccountActivity(USER, options()));
    expect(result.current.openOrdersRead.kind).toBe("loading");
  });

  it("无快照且终态失败：error，不得被判成 loading 或空 ready；Retry 只打挂单这一条", async () => {
    const refetch = vi.fn(async () => undefined as unknown);
    openOrdersMock.mockImplementation(() => ({
      data: undefined,
      isLoading: false,
      isError: true,
      refetch,
    }));
    const { result } = renderHook(() => useAccountActivity(USER, options()));
    const read = result.current.openOrdersRead;
    if (read.kind !== "error") throw new Error(`expected error, got ${read.kind}`);
    await act(async () => {
      read.retry();
    });
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("有旧快照但刷新失败：degraded，旧行保留", () => {
    openOrdersMock.mockImplementation(() => ({
      data: [],
      isLoading: false,
      isError: true,
      refetch: async () => undefined as unknown,
    }));
    const { result } = renderHook(() => useAccountActivity(USER, options()));
    expect(result.current.openOrdersRead.kind).toBe("degraded");
  });

  it("无地址：unavailable", () => {
    const { result } = renderHook(() => useAccountActivity(undefined, options()));
    expect(result.current.openOrdersRead.kind).toBe("unavailable");
  });
});
