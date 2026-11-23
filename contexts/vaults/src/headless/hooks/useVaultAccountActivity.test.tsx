import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { asAddress, HyperliquidTransport, type Address } from "@sigla/shared-kernel";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";

import type { VaultsRuntimeDeps } from "../providers/vaultsRuntime";
import { VaultsRuntimeProvider } from "../providers/VaultsRuntimeProvider";
import {
  useVaultFundingHistory,
  useVaultOpenOrders,
  useVaultOrderHistory,
  useVaultTradeHistory,
  useVaultTwapActivity,
} from "./useVaultAccountActivity";

const PARENT = asAddress("0xdfc24b077bc1425ad1dea75bcb6f8158e10df303");
const C1 = asAddress("0x010461c14e146ac35fe42271bdc1134ee31c703a");
const C2 = asAddress("0x31ca8395cf837de08b24da3f660e77761dfb974b");
const HLP = { id: PARENT, componentVaultAddresses: [C1, C2] };

function wireOrder(oid: number, timestamp: number, coin = "ETH") {
  return {
    coin,
    side: "B",
    limitPx: "2701.9",
    sz: "0.2762",
    oid,
    timestamp,
    triggerCondition: "N/A",
    isTrigger: false,
    triggerPx: "0.0",
    children: [],
    isPositionTpsl: false,
    reduceOnly: false,
    orderType: "Limit",
    origSz: "0.2762",
    tif: "Alo",
    cloid: null,
  };
}

function wireFill(tid: number, time: number, hash = "0xaa") {
  return {
    coin: "PUMP",
    px: "0.004873",
    sz: "28852.0",
    side: "B",
    time,
    startPosition: "0.0",
    dir: "Open Long",
    closedPnl: "0.0",
    hash,
    oid: tid,
    crossed: false,
    fee: "0.0",
    tid,
    feeToken: "USDC",
  };
}

function wireFunding(time: number, coin: string, szi: string) {
  return {
    time,
    hash: "0x0000000000000000000000000000000000000000000000000000000000000000",
    delta: { type: "funding", coin, usdc: "-0.5", szi, fundingRate: "0.0000125", nSamples: null },
  };
}

function setup() {
  const subscriptions = new FakeSubscriptionClient();
  const transport = new HyperliquidTransport();
  const deps = {
    infoClient: {
      userVaultEquities: vi.fn(),
      vaultDetails: vi.fn(),
      userNonFundingLedgerUpdates: vi.fn(),
      clearinghouseState: vi.fn(),
      spotClearinghouseState: vi.fn(),
      historicalOrders: vi.fn(async ({ user }: { readonly user: Address }): Promise<unknown> =>
        user === PARENT
          ? []
          : [
              {
                order: wireOrder(user === C1 ? 1 : 2, 10),
                status: "canceled",
                statusTimestamp: user === C1 ? 100 : 200,
              },
            ],
      ),
      twapHistory: vi.fn(async () => []),
      frontendOpenOrders: vi.fn(),
      userTwapSliceFills: vi.fn(async () => []),
      userFills: vi.fn(
        async ({
          user,
        }: {
          readonly user: Address;
          readonly aggregateByTime?: boolean;
        }): Promise<unknown> =>
          user === PARENT ? [] : [wireFill(user === C1 ? 11 : 21, user === C1 ? 100 : 200)],
      ),
      userFunding: vi.fn(
        async (_params: {
          readonly user: Address;
          readonly startTime: number;
          readonly endTime?: number;
        }): Promise<unknown> => [],
      ),
    },
    network: "testnet",
    ...subscriptions.realtime(transport),
  } satisfies VaultsRuntimeDeps;
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  function Wrapper({ children }: { readonly children: ReactNode }): React.ReactElement {
    return (
      <VaultsRuntimeProvider deps={deps}>
        <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
      </VaultsRuntimeProvider>
    );
  }
  return { subscriptions, transport, deps, Wrapper };
}

describe("useVaultOpenOrders", () => {
  it("Parent Vault：共享 transport 上逐地址订 openOrders，全部首帧到齐才出表，推送即重合并", async () => {
    const { Wrapper, subscriptions, transport } = setup();
    const { result, unmount } = renderHook(() => useVaultOpenOrders(HLP), { wrapper: Wrapper });

    await waitFor(() => expect(transport.activeChannelCount()).toBe(3));
    expect(subscriptions.opened).toEqual([
      `openOrders:${PARENT}`,
      `openOrders:${C1}`,
      `openOrders:${C2}`,
    ]);
    act(() => {
      subscriptions.push("openOrders", { user: PARENT }, { user: PARENT, orders: [] });
      subscriptions.push("openOrders", { user: C1 }, { user: C1, orders: [wireOrder(1, 100)] });
    });
    expect(result.current.isLoading).toBe(true);
    expect(result.current.state).toBeUndefined();

    act(() => {
      subscriptions.push("openOrders", { user: C2 }, { user: C2, orders: [wireOrder(2, 200)] });
    });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.state?.orders.map((order) => [order.address, order.oid])).toEqual([
      [C2, 2],
      [C1, 1],
    ]);
    expect(result.current.state?.isTruncated).toBe(false);

    const hundred = Array.from({ length: 100 }, (_, index) =>
      wireOrder(1_000 + index, 300 + index),
    );
    act(() => {
      subscriptions.push("openOrders", { user: C1 }, { user: C1, orders: hundred });
    });
    expect(result.current.state?.orders).toHaveLength(100);
    expect(result.current.state?.isTruncated).toBe(true);

    unmount();
    await waitFor(() => expect(transport.activeChannelCount()).toBe(0));
  });

  it("普通 vault 只订自身", async () => {
    const { Wrapper, subscriptions } = setup();
    const { result } = renderHook(
      () => useVaultOpenOrders({ id: C1, componentVaultAddresses: [] }),
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(subscriptions.opened).toEqual([`openOrders:${C1}`]));
    act(() => {
      subscriptions.push("openOrders", { user: C1 }, { user: C1, orders: [wireOrder(1, 1)] });
    });
    expect(result.current.state?.orders).toHaveLength(1);
  });
});

describe("useVaultOrderHistory", () => {
  it("按需取数：未展示不发请求；展示后合并全部地址按状态时间倒序", async () => {
    const { Wrapper, deps } = setup();
    const { result, rerender } = renderHook(
      ({ enabled }: { readonly enabled: boolean }) => useVaultOrderHistory(HLP, { enabled }),
      { wrapper: Wrapper, initialProps: { enabled: false } },
    );
    expect(deps.infoClient.historicalOrders).not.toHaveBeenCalled();

    rerender({ enabled: true });
    await waitFor(() => expect(result.current.rows).toHaveLength(2));
    expect(deps.infoClient.historicalOrders).toHaveBeenCalledTimes(3);
    expect(result.current.rows.map((row) => row.address)).toEqual([C2, C1]);
  });

  it("任一地址不成形 ⇒ isError，不展示缺腿的表", async () => {
    const { Wrapper, deps } = setup();
    deps.infoClient.historicalOrders.mockImplementation(async ({ user }) =>
      user === C2 ? { error: "boom" } : [],
    );
    const { result } = renderHook(() => useVaultOrderHistory(HLP, { enabled: true }), {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.rows).toEqual([]);
  });
});

describe("useVaultTwapActivity", () => {
  it("运行中 TWAP 走 twapStates 订阅并合并；历史 / 子单成交按需拉取", async () => {
    const { Wrapper, subscriptions, deps } = setup();
    const state = {
      coin: "BTC",
      side: "A",
      sz: "1",
      executedSz: "0",
      executedNtl: "0",
      minutes: 30,
      randomize: false,
      reduceOnly: false,
      timestamp: 5,
    };
    const { result } = renderHook(() => useVaultTwapActivity(HLP, { historyEnabled: true }), {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(subscriptions.opened).toContain(`twapStates:${C2}`));
    act(() => {
      subscriptions.push("twapStates", { user: PARENT }, { user: PARENT, states: [] });
      subscriptions.push("twapStates", { user: C1 }, { user: C1, states: [] });
      subscriptions.push("twapStates", { user: C2 }, { user: C2, states: [[9, state]] });
    });
    expect(result.current.active.rows.map((twap) => [twap.address, twap.twapId])).toEqual([
      [C2, 9],
    ]);

    await waitFor(() => expect(result.current.history.isLoading).toBe(false));
    expect(deps.infoClient.twapHistory).toHaveBeenCalledTimes(3);
    expect(deps.infoClient.userTwapSliceFills).toHaveBeenCalledTimes(3);
    expect(result.current.history.rows).toEqual([]);
    expect(result.current.sliceFills.rows).toEqual([]);
  });
});

describe("useVaultTradeHistory", () => {
  it("按需：展示后 HTTP 首帧合并全部地址，WS 增量按 tid 并入；离开即退订", async () => {
    const { Wrapper, deps, subscriptions, transport } = setup();
    const { result, rerender } = renderHook(
      ({ enabled }: { readonly enabled: boolean }) =>
        useVaultTradeHistory(HLP, { enabled, aggregate: false }),
      { wrapper: Wrapper, initialProps: { enabled: false } },
    );
    expect(deps.infoClient.userFills).not.toHaveBeenCalled();
    expect(transport.activeChannelCount()).toBe(0);

    rerender({ enabled: true });
    await waitFor(() => expect(result.current.rows).toHaveLength(2));
    expect(deps.infoClient.userFills).toHaveBeenCalledWith({ user: C1 });
    expect(result.current.rows.map((fill) => [fill.address, fill.tid])).toEqual([
      [C2, 21],
      [C1, 11],
    ]);
    await waitFor(() => expect(subscriptions.opened).toContain(`userFills:${C2}`));

    act(() => {
      // WS 快照（与首帧重叠）+ 新成交：按 tid 去重，新成交在前；同 hash 不同 tid 各成一行。
      subscriptions.push(
        "userFills",
        { user: C1 },
        { user: C1, isSnapshot: true, fills: [wireFill(12, 300, "0xsame"), wireFill(11, 100)] },
      );
      subscriptions.push(
        "userFills",
        { user: C2 },
        { user: C2, fills: [wireFill(22, 300, "0xsame")] },
      );
    });
    // WS 帧写进 query cache，React Query 异步通知订阅者。
    await waitFor(() =>
      expect(result.current.rows.map((fill) => fill.tid)).toEqual([12, 22, 21, 11]),
    );

    rerender({ enabled: false });
    await waitFor(() => expect(transport.activeChannelCount()).toBe(0));
  });

  it("Aggregate 开关同时作用于 HTTP 与 WS（aggregateByTime）", async () => {
    const { Wrapper, deps, subscriptions } = setup();
    const { result } = renderHook(
      () => useVaultTradeHistory(HLP, { enabled: true, aggregate: true }),
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(result.current.rows).toHaveLength(2));
    expect(deps.infoClient.userFills).toHaveBeenCalledWith({ user: C1, aggregateByTime: true });
    await waitFor(() => expect(subscriptions.opened).toContain(`userFills:true:${C1}`));
    act(() => {
      subscriptions.push(
        "userFills",
        { user: C1, aggregateByTime: true },
        { user: C1, fills: [wireFill(13, 400)] },
      );
    });
    await waitFor(() => expect(result.current.rows[0]?.tid).toBe(13));
  });

  it("某 component 到 HL 上限（2000 条）⇒ 合并表裁到它的最早一条，不留只剩其它地址的尾巴", async () => {
    const { Wrapper, deps, subscriptions } = setup();
    deps.infoClient.userFills.mockImplementation(async ({ user }) =>
      user === C1
        ? Array.from({ length: 2000 }, (_, index) => wireFill(10_000 + index, 5_000 - index))
        : user === C2
          ? [wireFill(1, 4_500), wireFill(2, 2_000)]
          : [],
    );
    const { result } = renderHook(
      () => useVaultTradeHistory(HLP, { enabled: true, aggregate: false }),
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.rows).toHaveLength(2001);
    expect(result.current.rows.at(-1)?.timestamp).toBe(3_001);
    expect(result.current.rows.some((fill) => fill.tid === 2)).toBe(false);

    // 停留期间 WS 增量按地址封顶 2000 条：截掉最旧的，覆盖下沿随之前移。
    await waitFor(() => expect(subscriptions.opened).toContain(`userFills:${C1}`));
    act(() => {
      subscriptions.push("userFills", { user: C1 }, { user: C1, fills: [wireFill(99_999, 6_000)] });
    });
    await waitFor(() => expect(result.current.rows[0]?.tid).toBe(99_999));
    expect(result.current.rows).toHaveLength(2001);
    expect(result.current.rows.at(-1)?.timestamp).toBe(3_002);
  });

  it("任一地址不成形 ⇒ isError", async () => {
    const { Wrapper, deps } = setup();
    deps.infoClient.userFills.mockImplementation(async ({ user }) =>
      user === C1 ? { error: "boom" } : [],
    );
    const { result } = renderHook(
      () => useVaultTradeHistory(HLP, { enabled: true, aggregate: false }),
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.rows).toEqual([]);
  });
});

describe("useVaultFundingHistory", () => {
  const HOUR = 3_600_000;
  const NOW = 1_791_172_554_000; // 2026-10-05T05:55:54Z

  it("普通地址：7 天窗口一次取完；多地址每腿一行不轧差，WS 结算追加", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    const { Wrapper, deps, subscriptions } = setup();
    deps.infoClient.userFunding.mockImplementation(async ({ user }) =>
      user === C1
        ? [wireFunding(NOW - 2 * HOUR, "USELESS", "75047")]
        : user === C2
          ? [wireFunding(NOW - 2 * HOUR, "USELESS", "-64342")]
          : [],
    );
    const { result } = renderHook(() => useVaultFundingHistory(HLP, { enabled: true }), {
      wrapper: Wrapper,
    });
    await waitFor(() => expect(result.current.rows).toHaveLength(2));
    vi.useRealTimers();
    expect(deps.infoClient.userFunding).toHaveBeenCalledTimes(3);
    expect(deps.infoClient.userFunding).toHaveBeenCalledWith({
      user: C1,
      startTime: NOW - 7 * 24 * HOUR,
      endTime: NOW,
    });
    expect(result.current.rows.map((row) => [row.address, row.szi])).toEqual([
      [C1, "75047"],
      [C2, "-64342"],
    ]);

    await waitFor(() => expect(subscriptions.opened).toContain(`userFundings:${C2}`));
    act(() => {
      subscriptions.push(
        "userFundings",
        { user: C2 },
        {
          user: C2,
          fundings: [
            {
              time: NOW - HOUR,
              coin: "USELESS",
              usdc: "0.2",
              szi: "-64342",
              fundingRate: "0.00001",
            },
          ],
        },
      );
    });
    await waitFor(() =>
      expect(result.current.rows.map((row) => [row.address, row.time])).toEqual([
        [C2, NOW - HOUR],
        [C1, NOW - 2 * HOUR],
        [C2, NOW - 2 * HOUR],
      ]),
    );
  });

  it("7 天窗口满页（被 HL 从旧端截断）⇒ 从现在起反向 1h / 2h… 回看，窗口内满页正向翻页，凑齐一页即停", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    const { Wrapper, deps } = setup();
    const hourRows = (hourEnd: number, count: number, offset = 0) =>
      Array.from({ length: count }, (_, index) =>
        wireFunding(hourEnd, `C${String(offset + index)}`, "1"),
      );
    deps.infoClient.userFunding.mockImplementation(async ({ user, startTime, endTime }) => {
      if (user !== C1) return [];
      // 7 天整窗：最旧 500 条（一周前）。
      if (startTime === NOW - 7 * 24 * HOUR) return hourRows(NOW - 7 * 24 * HOUR + 1, 500);
      // 最近 1h：本整点 300 条（不满页）。
      if (startTime === NOW - HOUR + 1) return hourRows(NOW - HOUR + 10, 300);
      // 再往前 2h：两整点各 300 条 ⇒ 满页 500 在第二个整点中途切开；从页尾时间本身续读（不是 +1），
      // 否则第二个整点剩下的 100 个币种会被漏掉。重叠的 200 条由合并去重。
      if (startTime === NOW - 3 * HOUR + 1)
        return [...hourRows(NOW - 2 * HOUR, 300), ...hourRows(NOW - 2 * HOUR + 5, 200, 300)];
      if (startTime === NOW - 2 * HOUR + 5) return hourRows(NOW - 2 * HOUR + 5, 300, 300);
      throw new Error(`unexpected window ${String(startTime)}-${String(endTime)}`);
    });
    const { result } = renderHook(
      () => useVaultFundingHistory({ id: C1, componentVaultAddresses: [] }, { enabled: true }),
      { wrapper: Wrapper },
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    vi.useRealTimers();
    expect(result.current.isError).toBe(false);
    expect(deps.infoClient.userFunding).toHaveBeenCalledTimes(4);
    expect(result.current.rows).toHaveLength(900);
    expect(new Set(result.current.rows.map((row) => `${String(row.time)}:${row.coin}`)).size).toBe(
      900,
    );
    expect(result.current.rows.some((row) => row.coin === "C599")).toBe(true);
    expect(result.current.rows[0]?.time).toBe(NOW - HOUR + 10);
    expect(result.current.rows.every((row) => row.time > NOW - 3 * HOUR)).toBe(true);
  });
});
