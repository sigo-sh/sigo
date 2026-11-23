import type { ReactElement } from "react";
import { act, waitFor } from "@testing-library/react";
import BigNumber from "bignumber.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TestAccountProvider } from "@sigla/account/testing";
import type { Address } from "@sigla/shared-kernel";
import type { SpotRuntime, useSpotOrderBook } from "@sigla/spot";
import {
  createTestSpotRuntime,
  resolveSpotOrderTicket,
  seedSpotOrderDraft,
  selectSpotMarket,
  SpotMarket,
  spotOrderDraftTestDriver,
  type TestSpotRuntime,
} from "@sigla/spot/testing";
import type { OrderBookPanelProps } from "@sigla/widgets";

import { SpotOrderBookView } from "./SpotOrderBookView";
import { renderWithSpotOrderTicket } from "./SpotOrderTicketContext.fixture";

const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 150,
  assetIndex: 107,
  wsCoin: "@107",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x7317beb7",
  isCanonical: false,
  isStrict: false,
});

type SpotOrderBookState = ReturnType<typeof useSpotOrderBook>;

const mocks = vi.hoisted(() => ({
  panel: vi.fn((_props: OrderBookPanelProps) => null),
  select: vi.fn(),
  setLayout: vi.fn(),
  state: undefined as SpotOrderBookState | undefined,
  selectSizeUnit: vi.fn(),
  mid: "38.125" as string | null,
  /** HL `recentTrades` 种子读口（wire：side B/A）；默认永不返回 = 成交 loading。 */
  recentTrades: vi.fn((): Promise<readonly unknown[]> => new Promise(() => undefined)),
  /** 真实 BBO 的 full-precision l2Book 种子（bid, ask）；undefined = 未就绪。 */
  bbo: undefined as { bid: string; ask: string } | undefined,
  openTrader: vi.fn(),
}));

// Chat 槽位读群预览缓存（需要 QueryClient），与盘口无关：替身。
vi.mock("../useMarketChatSlot", () => ({ useMarketChatSlot: () => null }));
vi.mock("@sigla/widgets", () => ({ OrderBookPanel: mocks.panel, OrderBookWidget: mocks.panel }));
vi.mock("@/platform/routing/useOpenTrader", () => ({
  useOpenTrader: () => mocks.openTrader,
  useTraderHref: () => (address: Address) => `/localized/traders/${address}`,
  useRecentTradeTraderLinks: () => ({
    getTraderHref: (address: Address) => `/localized/traders/${address}`,
    onOpenTrader: (address: Address) => {
      mocks.openTrader({ address });
    },
    formatTraderAddress: (address: Address) => address,
  }),
}));
vi.mock("./useSpotOrderSizeUnit", () => ({
  useSpotOrderSizeUnit: () => ({
    sizeUnit: "base",
    selectSizeUnit: mocks.selectSizeUnit,
  }),
}));
vi.mock("@sigla/trade-settings", () => ({
  useMarketPanelLayout: () => "stacked",
  useMarketPanelTab: () => "orderbook",
  setMarketPanelTab: vi.fn(),
  useAnimateOrderBook: () => true,
  setMarketPanelLayout: mocks.setLayout,
}));

/** ctx 帧：mid 是盘口 / 成交价格精度的参照价。 */
function ctxFrame(mid: string | null) {
  return {
    coin: "@107",
    markPx: "38",
    prevDayPx: "38",
    dayNtlVlm: "0",
    midPx: mid,
    circulatingSupply: "0",
  };
}

/**
 * 盘口状态面（grouping 选项 / 已选档 / 可视档位）是本文件的被测输入矩阵：runtime 的 `orderBooks` 端口
 * 换成直接交出 `mocks.state` 的替身，其余（活跃市场、ctx mid、BBO、成交）全走真 hook + fake runtime。
 */
const orderBooks = {
  forMarket: () => ({
    setMarket: () => undefined,
    getState: () => mocks.state as SpotOrderBookState,
    subscribe: () => () => undefined,
    dispose: () => undefined,
  }),
  retain: () => () => undefined,
} as unknown as SpotRuntime["orderBooks"];

function spotRuntime(): TestSpotRuntime {
  const bbo = mocks.bbo;
  const runtime = createTestSpotRuntime({
    markets: [market],
    assetCtxs: [ctxFrame(mocks.mid)],
    info: {
      recentTrades: mocks.recentTrades,
      l2Book: () =>
        bbo === undefined
          ? null
          : {
              coin: "@107",
              time: 1,
              levels: [[{ px: bbo.bid, sz: "1", n: 1 }], [{ px: bbo.ask, sz: "1", n: 1 }]],
            },
    },
  });
  return { ...runtime, orderBooks };
}

function pushMid(runtime: TestSpotRuntime, mid: string) {
  act(() => {
    runtime.sdk.push("activeSpotAssetCtx", { coin: "@107" }, { coin: "@107", ctx: ctxFrame(mid) });
  });
}

function lastPanelProps() {
  return mocks.panel.mock.calls.at(-1)?.[0];
}

/** 渲染并等活跃市场（以及有 mid 时的 ctx 首帧）落地：market 解析出来才有独立价差格式。 */
/** 未连接会话：真 useMasterAddress 回 undefined。 */
const signedOut = (ui: ReactElement) => (
  <TestAccountProvider account={null}>{ui}</TestAccountProvider>
);

async function renderView(ui: ReactElement, runtime: TestSpotRuntime = spotRuntime()) {
  const view = renderWithSpotOrderTicket(signedOut(ui), { market, spotRuntime: runtime });
  await waitFor(() => expect(lastPanelProps()?.market.formatSpread).toBeDefined());
  if (mocks.mid !== null) {
    await waitFor(() => expect(lastPanelProps()?.market.formatOfficialPrice("36")).toBe("36.000"));
  }
  return { ...view, rerender: (next: ReactElement) => view.rerender(signedOut(next)), runtime };
}

beforeEach(() => {
  // 宽屏（>= 1440）才沿用存储版式；窄窗恒为 tab（useEffectiveMarketPanelLayout）。
  Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
  mocks.mid = "38.125";
  mocks.recentTrades.mockReset();
  mocks.recentTrades.mockImplementation(() => new Promise(() => undefined));
  selectSpotMarket("HYPE/USDC");
});

describe("SpotOrderBookView grouping adapter", () => {
  beforeEach(() => {
    mocks.panel.mockClear();
    mocks.select.mockClear();
    mocks.setLayout.mockClear();
    mocks.selectSizeUnit.mockClear();
    mocks.bbo = undefined;
    seedSpotOrderDraft({
      side: "buy",
      orderType: "market",
      orderBasis: "size",
      sizeInput: "",
      valueInput: "",
      price: "",
    });
    mocks.state = {
      status: "empty",
      feed: "connecting",
      stale: false,
      freshness: "fresh",
      pendingOptionId: undefined,
      error: undefined,
      snapshot: undefined,
      options: [],
      selectedOptionId: undefined,
      select: mocks.select,
      retry: vi.fn(),
    };
  });

  it("renders neutral unready control without fake or stale levels", async () => {
    await renderView(<SpotOrderBookView />);
    expect(lastPanelProps()).toMatchObject({
      asks: [],
      bids: [],
      grouping: { options: [], selectedOptionId: undefined, disabled: true },
      layout: "stacked",
      sizeUnit: "base",
    });
    lastPanelProps()?.onSizeUnitChange("quote");
    lastPanelProps()?.onLayoutChange("large");
    expect(mocks.selectSizeUnit).toHaveBeenCalledWith("quote");
    expect(mocks.setLayout).toHaveBeenCalledWith("large");
  });

  it("compact 入口使用只读并排盘口，保留 grouping / 单位 / Animate 设置", async () => {
    await renderView(<SpotOrderBookView isCompact />);
    expect(lastPanelProps()).toMatchObject({
      variant: "sideBySide",
      animateLevelChanges: true,
      sizeUnit: "base",
      grouping: { disabled: true },
    });
    expect(lastPanelProps()?.onLevelClick).toBeUndefined();
    lastPanelProps()?.onSizeUnitChange("quote");
    expect(mocks.selectSizeUnit).toHaveBeenCalledWith("quote");
  });

  it("passes server-grouped levels and opaque selection, and binds row click to the limit draft", async () => {
    mocks.state = {
      status: "present",
      feed: "live",
      stale: false,
      freshness: "fresh",
      pendingOptionId: undefined,
      error: undefined,
      snapshot: {
        coin: "@107",
        time: 1,
        bids: [{ px: "38.1", sz: "2" }],
        asks: [{ px: "38.2", sz: "3" }],
      },
      options: [{ id: "sig:4", label: "0.01" }],
      selectedOptionId: "sig:4",
      activeStep: new BigNumber("0.01"),
      select: mocks.select,
      retry: vi.fn(),
    };

    await renderView(<SpotOrderBookView />);
    expect(lastPanelProps()).toMatchObject({
      asks: [{ px: "38.2", sz: "3" }],
      bids: [{ px: "38.1", sz: "2" }],
      grouping: {
        options: [{ id: "sig:4", label: "0.01" }],
        selectedOptionId: "sig:4",
        disabled: false,
      },
    });
    lastPanelProps()?.grouping?.onSelect("sig:4");
    act(() => {
      lastPanelProps()?.onLevelClick?.({
        level: { px: "38.1", sz: "2", total: "2", totalQuote: "76.2" },
        side: "bid",
        column: "size",
        unit: "base",
      });
    });
    expect(mocks.select).toHaveBeenCalledWith("sig:4");
    expect(spotOrderDraftTestDriver.read()).toMatchObject({
      price: "38.1",
      orderType: "limit",
      orderBasis: "size",
      sizeInput: "2",
    });
    expect(
      resolveSpotOrderTicket({
        draft: spotOrderDraftTestDriver.read(),
        market,
        availableBase: new BigNumber("10"),
        availableQuote: new BigNumber("381"),
        mid: "38.125",
        maxSlippageBps: 800,
        attempted: { buy: false, sell: false },
      }).fields.sizeRatio,
    ).toBe(20);
  });

  it("mid 迟到时盘口与成交不出价格，首帧按市场精度补零且不随 grouping 改变", async () => {
    mocks.state = {
      status: "present",
      feed: "live",
      stale: false,
      freshness: "fresh",
      pendingOptionId: undefined,
      error: undefined,
      snapshot: {
        coin: "@107",
        time: 1,
        bids: [{ px: "36", sz: "2" }],
        asks: [{ px: "36.001", sz: "3" }],
      },
      options: [
        { id: "sig:5", label: "0.001" },
        { id: "sig:3", label: "0.1" },
      ],
      selectedOptionId: "sig:5",
      activeStep: new BigNumber("0.001"),
      select: mocks.select,
      retry: vi.fn(),
    };

    mocks.mid = null;
    mocks.recentTrades.mockImplementation(() =>
      Promise.resolve([
        { px: "36", sz: "0.5", side: "B", hash: "0x1", time: 1, tid: 1, users: ["", ""] },
      ]),
    );
    const { rerender, runtime } = await renderView(<SpotOrderBookView />);
    await waitFor(() => expect(mocks.recentTrades).toHaveBeenCalled());
    expect(lastPanelProps()).toMatchObject({ bids: [], trades: [], tradesStatus: "loading" });
    pushMid(runtime, "38.125");
    await waitFor(() => expect(lastPanelProps()?.bids).toHaveLength(1));
    await waitFor(() => expect(lastPanelProps()?.trades).toHaveLength(1));
    expect(lastPanelProps()?.tradesStatus).toBe("ready");
    expect(lastPanelProps()?.trades).toHaveLength(1);
    expect(lastPanelProps()?.market.formatOfficialPrice("36")).toBe("36.000");
    expect(lastPanelProps()?.market.formatOfficialPrice("31.99")).toBe("31.990");
    expect(lastPanelProps()?.market.formatOfficialPrice("25")).toBe("25.000");

    mocks.state = {
      ...mocks.state,
      selectedOptionId: "sig:3",
      activeStep: new BigNumber("0.1"),
    };
    rerender(<SpotOrderBookView />);
    expect(lastPanelProps()?.market.formatOfficialPrice("36")).toBe("36.000");
    expect(lastPanelProps()?.market.formatOfficialPrice("31.9")).toBe("31.900");
  });

  it("isReadOnly（compact 盘口与下单表单不同屏，SIGLA-1114）时不注入 onLevelClick，档位不改订单草稿", async () => {
    await renderView(<SpotOrderBookView isReadOnly />);

    expect(lastPanelProps()).toBeDefined();
    expect(lastPanelProps()?.onLevelClick).toBeUndefined();
  });

  it.each(["failed", "empty"] as const)("参考价未到不覆盖成交 %s 与重试入口", async (status) => {
    mocks.mid = null;
    mocks.recentTrades.mockImplementation(() =>
      status === "failed" ? Promise.reject(new Error("recentTrades down")) : Promise.resolve([]),
    );
    await renderView(<SpotOrderBookView />);
    await waitFor(() => expect(lastPanelProps()?.tradesStatus).toBe(status));
    // 重试入口接的是成交 feed 的 retry：failed 时重拉种子（empty 时 feed 自身不重拉）。
    act(() => lastPanelProps()?.onTradesRetry?.());
    const expectedCalls = status === "failed" ? 2 : 1;
    await waitFor(() => expect(mocks.recentTrades).toHaveBeenCalledTimes(expectedCalls));
  });
});

describe("SpotOrderBookView spread", () => {
  beforeEach(() => {
    mocks.panel.mockClear();
    mocks.bbo = undefined;
    // 粗分组档：可视首档是「桶」而非 BBO——旧实现会把 0.2 的桶宽当成价差报出去。
    mocks.state = {
      status: "present",
      feed: "live",
      stale: false,
      freshness: "fresh",
      pendingOptionId: undefined,
      error: undefined,
      snapshot: {
        coin: "@107",
        time: 1,
        bids: [{ px: "4.5", sz: "2" }],
        asks: [{ px: "4.7", sz: "3" }],
      },
      options: [{ id: "sig:2", label: "0.1" }],
      selectedOptionId: "sig:2",
      activeStep: new BigNumber("0.1"),
      select: mocks.select,
      retry: vi.fn(),
    };
  });

  it("以真实 BBO 而非分组首档算价差，百分比分母取 mid", async () => {
    mocks.bbo = { bid: "4.5795", ask: "4.6252" };

    await renderView(<SpotOrderBookView />);

    await waitFor(() => expect(lastPanelProps()?.spreadMetrics?.spread?.toFixed()).toBe("0.0457"));
    expect(lastPanelProps()?.spreadMetrics?.spreadPct?.toFixed(3)).toBe("0.993");
    // 反证：旧口径会读成桶宽 0.2，或以买一价为分母的 0.998%。
    expect(lastPanelProps()?.spreadMetrics?.spread?.toFixed()).not.toBe("0.2");
    expect(lastPanelProps()?.spreadMetrics?.spreadPct?.toFixed(3)).not.toBe("0.998");
  });

  it("价差格式化不吃 grouping 补零，仍按 market 价格精度渲染", async () => {
    mocks.bbo = { bid: "4.5795", ask: "4.6252" };

    await renderView(<SpotOrderBookView />);

    // 盘口按 mid 量级恒为三位；价差保留原来的独立格式。
    expect(lastPanelProps()?.market.formatOfficialPrice("4.5")).toBe("4.500");
    expect(lastPanelProps()?.market.formatOfficialPrice("0.0457")).toBe("0.046");
    expect(lastPanelProps()?.market.formatSpread?.(new BigNumber("0.0457"))).toBe("0.045700");
  });

  it("BBO 未就绪时交出空读数，不从分组档兜底", async () => {
    await renderView(<SpotOrderBookView />);

    expect(lastPanelProps()?.spreadMetrics).toEqual({
      mid: null,
      spread: null,
      spreadPct: null,
      spreadBps: null,
    });
    // 可视档位不受影响。
    expect(lastPanelProps()?.bids).toEqual([{ px: "4.5", sz: "2" }]);
  });

  it("成交买卖方来自投影，价格数量保留原始字符串", async () => {
    const buyer = "0x1111111111111111111111111111111111111111" satisfies Address;
    const seller = "0x2222222222222222222222222222222222222222" satisfies Address;
    mocks.recentTrades.mockImplementation(() =>
      Promise.resolve([
        {
          px: "36.10",
          sz: "0.50",
          side: "A",
          hash: "0xabc",
          time: 9,
          tid: 3,
          users: [buyer, seller],
        },
      ]),
    );
    await renderView(<SpotOrderBookView />);
    await waitFor(() => expect(lastPanelProps()?.trades).toHaveLength(1));
    expect(lastPanelProps()?.trades[0]).toMatchObject({
      px: "36.10",
      sz: "0.50",
      hash: "0xabc",
      time: 9,
      tid: 3,
      buyer,
      seller,
    });
    expect(lastPanelProps()?.traderLinks?.getTraderHref(seller)).toBe(
      `/localized/traders/${seller}`,
    );
  });
});
