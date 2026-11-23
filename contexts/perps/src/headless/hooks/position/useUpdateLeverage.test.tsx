// @vitest-environment jsdom
// SIGLA-498 / ADR-0311：Trading Mode 写的回执与 reconcile——交易所 ack 与后置刷新是两个阶段，
// 只有 HL 明确拒绝才是 rejected，传输层未知必须按 `(user, coin)` 权威投影收敛。分类表本身见
// `tradingModeReceipt.test`；这里钉 hook 的接线：权威态补齐、乐观回写、reconcile 与防重。
import type { JSX, PropsWithChildren } from "react";
import { ApiRequestError } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { asAddress } from "@sigla/shared-kernel";

import type { TradingModeSelection } from "../../../application/margin/tradingModePolicy";
import { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { PerpsExchangeRepository } from "../../../infrastructure/exchange/PerpsExchangeRepository";
import type { PerpsOrderSubmissionWriter } from "../../../infrastructure/exchange/PerpsOrderSubmissionWriter";
import { useTradingMode } from "../../stores/useTradingMode";
import {
  TRADING_MODE_RECONCILE_TIMEOUT_MS,
  useTradingModeWrites,
} from "../../stores/useTradingModeWrites";
import { useExchangeBundle } from "../order/useExchangeRepo";
import { useTradeCapacity } from "../order/useTradeCapacity";
import { useUpdateLeverage } from "./useUpdateLeverage";

vi.mock("@sigla/account", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@sigla/account")>()),
  useTradingSigner: () => ({}) as never,
}));
vi.mock("../order/useExchangeRepo", () => ({ useExchangeBundle: vi.fn() }));
vi.mock("../order/useTradeCapacity", () => ({ useTradeCapacity: vi.fn() }));
/** 账户读的写后回读观察点（SIG-64 起回读即 feed 的 refreshAll）。 */
const accountFeeds = vi.hoisted(() => ({
  summary: { refresh: vi.fn(), refreshAll: vi.fn(() => Promise.resolve()) },
  openOrders: { refresh: vi.fn(), refreshAll: vi.fn(() => Promise.resolve()) },
}));
vi.mock("../../providers/perpsRuntimeSlot", () => ({
  usePerpsRuntime: () => ({
    tradeCapacity: capacityFeed,
    isOnline: () => true,
    account: accountFeeds,
  }),
}));

/** reconcile 观察的是 feed 自己的 store（sheet 可能已关，不能靠 hook 的订阅续命）。 */
const capacityStore = {
  state: { capacity: undefined } as { capacity: { tradingMode: TradingModeSelection } | undefined },
  listeners: new Set<(s: unknown) => void>(),
  getState() {
    return capacityStore.state;
  },
  subscribe(listener: (s: unknown) => void) {
    capacityStore.listeners.add(listener);
    return () => capacityStore.listeners.delete(listener);
  },
  push(tradingMode: TradingModeSelection | undefined) {
    capacityStore.state = { capacity: tradingMode === undefined ? undefined : { tradingMode } };
    for (const listener of capacityStore.listeners) listener(capacityStore.state);
  },
};
const releaseCapacity = vi.fn();
const capacityFeed = {
  retain: vi.fn(() => releaseCapacity),
  storeFor: () => capacityStore,
};

const addr = asAddress("0x1111111111111111111111111111111111111111");
const BTC = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 40,
  onlyIsolated: false,
  isDelisted: false,
});
const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

const updateLeverage = vi.fn<PerpsExchangeRepository["updateLeverage"]>();
const bundle = {
  repo: { updateLeverage } as unknown as PerpsExchangeRepository,
  writer: { signerAddress: async () => addr } as unknown as PerpsOrderSubmissionWriter,
} as NonNullable<ReturnType<typeof useExchangeBundle>>;

/** 权威投影 = `(user, coin)` 的 activeAssetData.leverage；测试直接摆它。 */
function setAuthoritative(tradingMode: TradingModeSelection | undefined): void {
  vi.mocked(useTradeCapacity).mockReturnValue(
    tradingMode === undefined ? undefined : ({ tradingMode } as never),
  );
}

function wrapper(qc: QueryClient) {
  return function Wrapper({ children }: PropsWithChildren): JSX.Element {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };
}

function renderWriter(
  qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } }),
  target: PerpMarket = market,
) {
  return renderHook(() => useUpdateLeverage(addr, target), { wrapper: wrapper(qc) });
}

beforeEach(() => {
  vi.mocked(useExchangeBundle).mockReturnValue(bundle);
  setAuthoritative({ leverage: 20, marginMode: "cross" });
  updateLeverage.mockResolvedValue(undefined);
  useTradingMode.setState({ byCoin: {} });
  useTradingModeWrites.setState({ byKey: {} });
  capacityStore.state = { capacity: undefined };
  capacityStore.listeners.clear();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Trading Mode 写的回执", () => {
  it("HL 受理即 accepted：未编辑维度由权威态补齐，per-coin 缓存乐观回写", async () => {
    const { result } = renderWriter();

    const receipt = await act(() => result.current.submit({ kind: "leverage", leverage: 10 }));

    expect(receipt).toEqual({
      status: "accepted",
      finality: "filled",
      tone: "success",
      code: "tradingMode.leverageUpdated",
      params: { coin: "ETH", setting: "leverage", leverage: "10", marginMode: "cross" },
    });
    expect(updateLeverage).toHaveBeenCalledWith(market, { isCross: true, leverage: 10 });
    expect(useTradingMode.getState().byCoin["ETH"]).toEqual({ leverage: 10, marginMode: "cross" });
  });

  it("受理之后账户刷新失败仍是 accepted（回读在后台，只记日志）", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    accountFeeds.summary.refreshAll.mockRejectedValueOnce(new Error("network down"));
    const { result } = renderWriter(qc);

    const receipt = await act(() => result.current.submit({ kind: "leverage", leverage: 10 }));

    expect(receipt).toMatchObject({ status: "accepted", code: "tradingMode.leverageUpdated" });
    expect(result.current.awaitingConfirmation).toBe(false);
  });

  it("乐观回写同步抛错（RN 无 localStorage）不挡账户回读，回执仍是受理", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const qc = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const { setSelection } = useTradingMode.getState();
    useTradingMode.setState({
      setSelection: () => {
        throw new Error("localStorage is not defined");
      },
    });
    const { result } = renderWriter(qc);

    const receipt = await act(() => result.current.submit({ kind: "leverage", leverage: 10 }));

    useTradingMode.setState({ setSelection });
    expect(accountFeeds.summary.refreshAll).toHaveBeenCalled();
    expect(receipt).toMatchObject({ status: "accepted", code: "tradingMode.leverageUpdated" });
  });

  it("HL 明确拒绝 → rejected，原文透传且不进 reconcile", async () => {
    const reason = "Isolated position does not have sufficient margin available";
    updateLeverage.mockRejectedValue(
      new ApiRequestError({ status: "err", response: reason }, reason),
    );
    const { result } = renderWriter();

    const receipt = await act(() =>
      result.current.submit({ kind: "marginMode", marginMode: "isolated" }),
    );

    expect(receipt).toMatchObject({
      status: "rejected",
      code: "tradingMode.rejected",
      params: { error: reason },
    });
    expect(result.current.awaitingConfirmation).toBe(false);
  });

  it("签名者未就绪 → notSent（请求从未离开客户端），不占用 reconcile 窗口", async () => {
    vi.mocked(useExchangeBundle).mockReturnValue(undefined);
    const { result } = renderWriter();

    const receipt = await act(() => result.current.submit({ kind: "leverage", leverage: 10 }));

    expect(receipt).toMatchObject({ status: "notSent", code: "submission.notSent" });
    expect(result.current.awaitingConfirmation).toBe(false);
    expect(updateLeverage).not.toHaveBeenCalled();
  });

  it("权威态未就绪 → notSent，不拿本地缓存猜写 payload", async () => {
    setAuthoritative(undefined);
    const { result } = renderWriter();

    const receipt = await act(() => result.current.submit({ kind: "leverage", leverage: 10 }));

    expect(receipt).toMatchObject({ status: "notSent", code: "submission.notSent" });
    expect(updateLeverage).not.toHaveBeenCalled();
  });
});

describe("unknown 的 reconcile 与盲重试防线", () => {
  const transportDown = new Error("fetch failed");

  it("传输层未知 → unknown，且在权威态收敛前不再发第二个 updateLeverage", async () => {
    updateLeverage.mockRejectedValue(transportDown);
    const { result } = renderWriter();

    const first = await act(() => result.current.submit({ kind: "leverage", leverage: 10 }));
    expect(first).toEqual({
      status: "unknown",
      finality: "failed",
      tone: "warning",
      code: "tradingMode.unconfirmed",
      params: { coin: "ETH", setting: "leverage", leverage: "10", marginMode: "cross" },
    });
    await waitFor(() => expect(result.current.awaitingConfirmation).toBe(true));

    updateLeverage.mockResolvedValue(undefined);
    const replay = await act(() => result.current.submit({ kind: "leverage", leverage: 10 }));

    expect(replay).toEqual(first);
    expect(updateLeverage).toHaveBeenCalledTimes(1);
  });

  it("权威投影收敛到目标即解除封锁并释放 feed，可以再发新意图", async () => {
    updateLeverage.mockRejectedValue(transportDown);
    const { result } = renderWriter();
    await act(() => result.current.submit({ kind: "leverage", leverage: 10 }));
    await waitFor(() => expect(result.current.awaitingConfirmation).toBe(true));
    expect(capacityFeed.retain).toHaveBeenCalledTimes(1);

    // HL 其实已经受理了：权威投影下一帧回读成 10x。
    await act(async () => capacityStore.push({ leverage: 10, marginMode: "cross" }));
    expect(result.current.awaitingConfirmation).toBe(false);
    expect(releaseCapacity).toHaveBeenCalledTimes(1);

    setAuthoritative({ leverage: 10, marginMode: "cross" });
    updateLeverage.mockResolvedValue(undefined);
    const next = await act(() => result.current.submit({ kind: "leverage", leverage: 5 }));

    expect(next).toMatchObject({ status: "accepted" });
    expect(updateLeverage).toHaveBeenCalledTimes(2);
  });

  it("权威投影推到别的值不算收敛，仍然封锁", async () => {
    updateLeverage.mockRejectedValue(transportDown);
    const { result } = renderWriter();
    await act(() => result.current.submit({ kind: "leverage", leverage: 10 }));
    await waitFor(() => expect(result.current.awaitingConfirmation).toBe(true));

    await act(async () => capacityStore.push({ leverage: 20, marginMode: "cross" }));
    expect(result.current.awaitingConfirmation).toBe(true);
  });

  it("reconcile 窗口耗尽 = HL 没收到，放行重试（不永久锁死写入口）", async () => {
    vi.useFakeTimers();
    try {
      updateLeverage.mockRejectedValue(transportDown);
      const { result } = renderWriter();
      await act(async () => {
        void result.current.submit({ kind: "leverage", leverage: 10 });
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(result.current.awaitingConfirmation).toBe(true);

      await act(async () => vi.advanceTimersByTimeAsync(TRADING_MODE_RECONCILE_TIMEOUT_MS));

      expect(result.current.awaitingConfirmation).toBe(false);
      expect(releaseCapacity).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("封锁按 (user, coin) 隔离：ETH 的未确认写不挡 BTC", async () => {
    updateLeverage.mockRejectedValue(transportDown);
    const eth = renderWriter();
    await act(() => eth.result.current.submit({ kind: "leverage", leverage: 10 }));
    await waitFor(() => expect(eth.result.current.awaitingConfirmation).toBe(true));

    const btc = renderWriter(undefined, BTC);
    expect(btc.result.current.awaitingConfirmation).toBe(false);

    updateLeverage.mockResolvedValue(undefined);
    const outcome = await act(() => btc.result.current.submit({ kind: "leverage", leverage: 5 }));
    expect(outcome).toMatchObject({ status: "accepted" });
    expect(updateLeverage).toHaveBeenCalledWith(BTC, { isCross: true, leverage: 5 });
  });

  // 改杠杆与切保证金模式发的是**同一个** HL action：只挡住一个入口等于没挡——另一个会拿
  // 尚未刷新的权威值把刚生效的改动写回去。
  it("同一 (user, coin) 的两个写入口共享封锁，第二个入口也发不出去", async () => {
    updateLeverage.mockRejectedValue(transportDown);
    const leverageEntry = renderWriter();
    await act(() => leverageEntry.result.current.submit({ kind: "leverage", leverage: 10 }));
    await waitFor(() => expect(leverageEntry.result.current.awaitingConfirmation).toBe(true));

    const marginModeEntry = renderWriter();
    expect(marginModeEntry.result.current.awaitingConfirmation).toBe(true);

    updateLeverage.mockResolvedValue(undefined);
    const outcome = await act(() =>
      marginModeEntry.result.current.submit({ kind: "marginMode", marginMode: "isolated" }),
    );

    expect(outcome).toMatchObject({ status: "unknown" });
    expect(updateLeverage).toHaveBeenCalledTimes(1);
  });

  it("同一帧连点两次只发一个 exchange action，两次拿到同一个终态", async () => {
    // 第二次点击发生在第一次仍在飞时：只有同步闩挡得住（`isPending` 是渲染期快照）。
    let land: () => void = () => undefined;
    const inFlight = new Promise<void>((resolve) => {
      land = resolve;
    });
    updateLeverage.mockReturnValue(inFlight);
    const { result } = renderWriter();

    let both: Promise<[unknown, unknown]> | undefined;
    await act(async () => {
      both = Promise.all([
        result.current.submit({ kind: "leverage", leverage: 10 }),
        result.current.submit({ kind: "leverage", leverage: 10 }),
      ]);
      land();
      await both;
    });

    const [first, second] = await both!;
    expect(first).toEqual(second);
    expect(first).toMatchObject({ status: "accepted" });
    expect(updateLeverage).toHaveBeenCalledTimes(1);
  });

  it("改杠杆在飞时切保证金模式：不复用改杠杆的回执，也不并发再发，回 notSent", async () => {
    let land: () => void = () => undefined;
    updateLeverage.mockReturnValue(
      new Promise<void>((resolve) => {
        land = resolve;
      }),
    );
    const leverageEntry = renderWriter();
    const marginModeEntry = renderWriter();

    let both: Promise<[unknown, unknown]> | undefined;
    await act(async () => {
      both = Promise.all([
        leverageEntry.result.current.submit({ kind: "leverage", leverage: 10 }),
        marginModeEntry.result.current.submit({ kind: "marginMode", marginMode: "isolated" }),
      ]);
      land();
      await both;
    });

    const [leverage, marginMode] = await both!;
    expect(leverage).toMatchObject({ status: "accepted", code: "tradingMode.leverageUpdated" });
    expect(marginMode).toMatchObject({
      status: "notSent",
      code: "submission.notSent",
      params: { setting: "marginMode", error: "Another trading mode update is in flight" },
    });
    expect(updateLeverage).toHaveBeenCalledTimes(1);
  });
});
