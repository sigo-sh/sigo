// useSpotOrderTicket 的市场接线（SIGLA-491）：controller 必须把当前 market 喂进草稿投影，
// 换 pair 后 render 期读到的 fields 与随后落库的 store 都不得残留旧 pair 的价 / 量。
// 只 mock controller 的数据依赖（签名 / 余额 / 行情 / repo），草稿链路走真实实现。
import type { ReactNode } from "react";
import { HttpTransport, InfoClient } from "@nktkas/hyperliquid";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AccountSessionProvider, type AccountContextValue } from "@sigla/account";
import { bindRuntime, platformRuntimeSlot, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import {
  ACTIVE_MARKET_DATA_DEMAND,
  DATA_ONLY_MARKET_DATA_DEMAND,
  IDLE_MARKET_DATA_DEMAND,
} from "@sigla/shared-kernel";
import {
  createTestPlatformRuntime,
  FakeSubscriptionClient,
  MemoryHlBookGroupingPreferenceStore,
} from "@sigla/shared-kernel/testing";

import { SpotMarket } from "../../../domain/entities/SpotMarket";
import { SpotRuntimeProvider } from "../../../index";
import { seedSpotOrderDraft, spotOrderDraftTestDriver } from "../../../testing";
import { useSpotOrderTicket } from "./useSpotOrderTicket";

/** 跨市场 Chase seam 进 runtime 依赖：须稳定引用，内联箭头会让每次渲染重建票据。 */
const readNoOtherChase = () => 0;

const noop = async () => undefined;
const auth: AccountContextValue = {
  state: { kind: "SignedOut" },
  masterWallet: null,
  agentWallet: null,
  refreshError: null,
  enable: { pending: false, step: null, phase: null, error: null },
  builderFee: { pending: false, error: null },
  logout: noop,
  canClearLocalAgent: false,
  disconnectAndClearLocalAgent: noop,
  refresh: noop,
  invalidateAgent: noop,
  enableTrading: async () => true,
  cancelEnableTrading: () => undefined,
  approveBuilderFee: noop,
  revokeBuilderFee: noop,
  nextMasterNonce: () => 1788900000000,
  connect: () => undefined,
};

const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const sdk = new FakeSubscriptionClient();
const deps = {
  infoClient: new InfoClient({ transport: new HttpTransport() }),
  ...sdk.realtime(),
  network: "testnet" as const,
  orderBookPreferences: new MemoryHlBookGroupingPreferenceStore(),
  isOnline: () => true,
};
function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={query}>
      <RuntimeRegistryProvider
        create={() => [bindRuntime(platformRuntimeSlot, createTestPlatformRuntime())]}
      >
        <AccountSessionProvider value={auth}>
          <SpotRuntimeProvider deps={deps}>{children}</SpotRuntimeProvider>
        </AccountSessionProvider>
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

const purrMarket = new SpotMarket({
  name: "PURR",
  tokenIdx: 1,
  assetIndex: 0,
  wsCoin: "@0",
  szDecimals: 0,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x00000000000000000000000000000001",
  isCanonical: true,
  isStrict: false,
});

const hypeMarket = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 150,
  wsCoin: "@150",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x00000000000000000000000000000002",
  isCanonical: false,
  isStrict: false,
});

describe("useSpotOrderTicket 的市场接线", () => {
  beforeEach(() => {
    seedSpotOrderDraft();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json(null)),
    );
  });
  afterEach(() => {
    cleanup();
    query.clear();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("编辑只发布成品值，Context 的 controller 身份保持稳定", () => {
    const { result } = renderHook(
      () =>
        useSpotOrderTicket({
          market: hypeMarket,
          address: undefined,
          maxSlippageBps: 50,
          demand: ACTIVE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper },
    );
    const controller = result.current;
    act(() => {
      controller.dispatch({ type: "enterPrice", value: "25" });
    });
    expect(result.current).toBe(controller);
  });

  it("展示隐藏时冻结一切发布（含编辑），恢复时读出最新草稿", async () => {
    const { result, rerender } = renderHook(
      ({ displayActive }) =>
        useSpotOrderTicket({
          market: hypeMarket,
          address: undefined,
          maxSlippageBps: 50,
          demand: displayActive ? ACTIVE_MARKET_DATA_DEMAND : IDLE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper, initialProps: { displayActive: true } },
    );
    const ticket = result.current;
    const before = ticket.display.getSnapshot();
    const nextBasis = before.fields.orderBasis === "size" ? "value" : "size";
    const seen = vi.fn();
    const off = ticket.display.subscribe(seen);

    rerender({ displayActive: false });
    await act(async () => sdk.push("allMids", {}, { mids: { "@150": "30" } }));
    expect(ticket.display.getSnapshot()).toBe(before);
    expect(seen).not.toHaveBeenCalled();

    act(() => ticket.dispatch({ type: "switchSizeBasis", basis: nextBasis }));
    expect(ticket.display.getSnapshot()).toBe(before);
    expect(seen).not.toHaveBeenCalled();

    rerender({ displayActive: true });
    await waitFor(() => expect(ticket.display.getSnapshot().fields.orderBasis).toBe(nextBasis));
    off();
  });

  it("sheet 遮挡（只要数据）不撤订阅，恢复展示即发布遮挡期间收到的行情", async () => {
    const { result, rerender } = renderHook(
      ({ demand }) =>
        useSpotOrderTicket({
          market: hypeMarket,
          address: undefined,
          maxSlippageBps: 50,
          demand,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper, initialProps: { demand: ACTIVE_MARKET_DATA_DEMAND } },
    );
    await act(async () => sdk.push("allMids", {}, { mids: { "@150": "25" } }));
    await waitFor(() => expect(result.current.display.getSnapshot().fields.mid).toBe("25"));
    const ticket = result.current;

    rerender({ demand: DATA_ONLY_MARKET_DATA_DEMAND });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(sdk.activeKeys()).toContain("allMids");
    await act(async () => sdk.push("allMids", {}, { mids: { "@150": "30" } }));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 120));
    });
    expect(ticket.display.getSnapshot().fields.mid).toBe("25");

    rerender({ demand: ACTIVE_MARKET_DATA_DEMAND });
    await waitFor(() => expect(ticket.display.getSnapshot().fields.mid).toBe("30"));
  });

  it("sheet 开着时新建的票据（换币）也持有输入订阅，不等 sheet 关掉", async () => {
    renderHook(
      () =>
        useSpotOrderTicket({
          market: hypeMarket,
          address: undefined,
          maxSlippageBps: 50,
          demand: DATA_ONLY_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper },
    );
    await waitFor(() => expect(sdk.activeKeys()).toContain("allMids"));
  });

  it("限价意图不依赖 mid，行情更新后逐侧裁决与输入引用保持稳定", async () => {
    const { result } = renderHook(
      () =>
        useSpotOrderTicket({
          market: hypeMarket,
          address: undefined,
          maxSlippageBps: 50,
          demand: ACTIVE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper },
    );
    act(() => {
      result.current.dispatch({ type: "switchOrderType", orderType: "limit" });
      result.current.dispatch({ type: "enterPrice", value: "25" });
      result.current.dispatch({ type: "enterSize", value: "1" });
    });
    const before = result.current.display.getSnapshot();
    await act(async () => {
      sdk.push("allMids", {}, { mids: { "@150": "30" } });
    });
    await waitFor(() => expect(result.current.display.getSnapshot().fields.mid).toBe("30"));
    const after = result.current.display.getSnapshot();
    expect(after.fields.price).toBe("25");
    expect(after.buy).toBe(before.buy);
    expect(after.sell).toBe(before.sell);
  });

  // SIGLA-1100：ALO 穿价判据读 bbo feed——hook 必须把 bbo 喂进草稿裁决，不止给 chase。
  it("Limit + ALO 买价触及 bbo ask 即裁为 postOnlyCrossesAsk", async () => {
    const { result } = renderHook(
      () =>
        useSpotOrderTicket({
          market: hypeMarket,
          address: undefined,
          maxSlippageBps: 50,
          demand: ACTIVE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper },
    );
    act(() => {
      result.current.dispatch({ type: "switchOrderType", orderType: "limit" });
      result.current.dispatch({ type: "setTimeInForce", timeInForce: "Alo" });
      result.current.dispatch({ type: "enterPrice", value: "25" });
      result.current.dispatch({ type: "enterSize", value: "1" });
    });
    // 未登录 ⇒ 主原因被 writerNotReady 覆写；价格框反馈不受影响，看它。
    const priceIssue = () => result.current.display.getSnapshot().buy.feedback.get("price")?.code;
    expect(priceIssue()).toBeUndefined();
    await act(async () => {
      sdk.push(
        "bbo",
        { coin: "@150" },
        {
          coin: "@150",
          time: 1,
          bbo: [
            { px: "24.9", sz: "1", n: 1 },
            { px: "25", sz: "1", n: 1 },
          ],
        },
      );
    });
    await waitFor(() => expect(priceIssue()).toBe("postOnlyCrossesAsk"));
  });

  it("展示负载不会重置首个 100ms 截止，持续消息保持一个任务，编辑即时发布", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let clock = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const { result, unmount } = renderHook(
      () =>
        useSpotOrderTicket({
          market: hypeMarket,
          address: undefined,
          maxSlippageBps: 50,
          demand: ACTIVE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper },
    );
    const ticket = result.current;
    const off = ticket.display.subscribe(() => {
      clock += 200;
    });
    act(() => ticket.dispatch({ type: "enterPrice", value: "25" }));
    const before = ticket.display.getSnapshot();
    act(() => sdk.push("allMids", {}, { mids: { "@150": "30" } }));
    const tasks = vi.getTimerCount();
    for (const mid of ["31", "32", "33", "34"]) {
      act(() => {
        vi.advanceTimersByTime(20);
        sdk.push("allMids", {}, { mids: { "@150": mid } });
      });
      // 其它接收源已有的定时任务可以结束；持续输入不得增加待处理任务。
      expect(vi.getTimerCount()).toBeLessThanOrEqual(tasks);
      expect(ticket.display.getSnapshot()).toBe(before);
    }
    act(() => vi.advanceTimersByTime(19));
    expect(ticket.display.getSnapshot()).toBe(before);
    act(() => vi.advanceTimersByTime(1));
    expect(ticket.display.getSnapshot().fields.mid).toBe("34");
    act(() => {
      sdk.push("allMids", {}, { mids: { "@150": "35" } });
      ticket.dispatch({ type: "enterPrice", value: "26" });
    });
    expect(ticket.display.getSnapshot().fields).toMatchObject({ mid: "35", price: "26" });
    off();
    unmount();
  });

  it("换 pair 后 controller 首帧即不带旧 pair 的价 / 量，并把隔离结果落库", () => {
    const { result, rerender } = renderHook(
      ({ market }: { market: SpotMarket }) =>
        useSpotOrderTicket({
          market,
          address: undefined,
          maxSlippageBps: 50,
          demand: ACTIVE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper, initialProps: { market: purrMarket } },
    );

    act(() => {
      result.current.dispatch({ type: "switchOrderType", orderType: "limit" });
    });
    act(() => {
      result.current.dispatch({ type: "enterPrice", value: "0.3" });
      result.current.dispatch({ type: "enterSize", value: "12" });
    });
    expect(result.current.display.getSnapshot().fields).toMatchObject({
      price: "0.3",
      sizeInput: "12",
    });

    rerender({ market: hypeMarket });

    expect(result.current.display.getSnapshot().fields).toMatchObject({
      orderType: "limit",
      price: "",
      sizeInput: "",
    });
    expect(spotOrderDraftTestDriver.read()).toMatchObject({ price: "", sizeInput: "" });
  });

  it("换 pair 后立刻 dispatch 也写在新 pair 的空白草稿上", () => {
    seedSpotOrderDraft({ orderType: "limit", price: "0.3", sizeInput: "12" }, purrMarket.wsCoin);

    const { result } = renderHook(
      () =>
        useSpotOrderTicket({
          market: hypeMarket,
          address: undefined,
          maxSlippageBps: 50,
          demand: ACTIVE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper },
    );

    act(() => {
      result.current.dispatch({ type: "enterSize", value: "2.76" });
    });

    expect(spotOrderDraftTestDriver.read()).toMatchObject({ price: "", sizeInput: "2.76" });
  });

  it("A→B→A 不恢复旧草稿，旧 controller 与旧市场事件不能改写新实例", async () => {
    const { result, rerender, unmount } = renderHook(
      ({ market }: { market: SpotMarket }) =>
        useSpotOrderTicket({
          market,
          address: undefined,
          maxSlippageBps: 50,
          demand: ACTIVE_MARKET_DATA_DEMAND,
          readOtherChaseActiveCount: readNoOtherChase,
        }),
      { wrapper, initialProps: { market: purrMarket } },
    );
    act(() => {
      result.current.dispatch({ type: "enterPrice", value: "0.3" });
      result.current.dispatch({ type: "enterSize", value: "12" });
    });
    expect(result.current.display.getSnapshot().fields).toMatchObject({
      price: "0.3",
      sizeInput: "12",
    });
    const old = result.current;

    rerender({ market: hypeMarket });
    act(() => result.current.dispatch({ type: "enterPrice", value: "25" }));
    expect(result.current.display.getSnapshot().fields).toMatchObject({
      price: "25",
      sizeInput: "",
    });
    act(() => old.dispatch({ type: "enterPrice", value: "999" }));
    expect(result.current.display.getSnapshot().fields.price).toBe("25");

    rerender({ market: purrMarket });
    await waitFor(() => expect(sdk.activeKeys()).toContain("allMids"));
    await act(async () => sdk.push("allMids", {}, { mids: { "@150": "26", "@0": "0.31" } }));
    await waitFor(() =>
      expect(result.current.display.getSnapshot().fields).toMatchObject({
        mid: "0.31",
        price: "",
        sizeInput: "",
      }),
    );
    unmount();
  });
});
