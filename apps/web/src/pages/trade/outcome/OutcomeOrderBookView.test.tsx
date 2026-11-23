// @vitest-environment jsdom
import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { outcomeRuntimeSlot, type OutcomeOrderTicketController } from "@sigla/outcome";
import {
  createFakeOutcomeOrderExecutor,
  createTestOutcomeRuntime,
  OUTCOME_SZ_DECIMALS,
  outcomeActiveStore,
  OutcomeMarket,
  outcomeOrderDraftTestDriver,
  OutcomeOrderTicketRuntime,
  seedOutcomeOrderDraft,
} from "@sigla/outcome/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";
import { FakeSubscriptionClient } from "@sigla/shared-kernel/testing";
import type { OrderBookPanelProps } from "@sigla/widgets";

import { act, render as renderI18n, waitFor } from "@/platform/i18n/renderWithI18n.fixture";

import { OutcomeOrderBookView } from "./OutcomeOrderBookView";

const mocks = vi.hoisted(() => ({
  ticket: undefined as unknown,
  panel: vi.fn((_props: OrderBookPanelProps) => null),
  setLayout: vi.fn(),
  setSizeUnit: vi.fn(),
}));

// Chat 槽位读群预览缓存（需要 QueryClient），与盘口无关：替身。
vi.mock("../useMarketChatSlot", () => ({ useMarketChatSlot: () => null }));
vi.mock("@sigla/widgets", () => ({ OrderBookPanel: mocks.panel }));
vi.mock("@sigla/trade-settings", () => ({
  useMarketPanelLayout: () => "stacked",
  useMarketPanelTab: () => "orderbook",
  setMarketPanelTab: vi.fn(),
  useAnimateOrderBook: () => true,
  setMarketPanelLayout: mocks.setLayout,
  useOrderSizeUnit: () => "base",
  setOrderSizeUnit: mocks.setSizeUnit,
}));

vi.mock("./OutcomeOrderTicketContext", () => ({
  useOptionalOutcomeOrderTicketContext: () => ({ ticket: mocks.ticket }),
}));

/**
 * 活跃市场 / 盘口 / 成交都走真 hook：fake `/info` 给 standalone outcome 7003「Fixture」（Yes coin `#70030`），
 * 活跃 slug 选中它；分组盘口经 raw book source（`l2` 帧）、未分组簿与成交经 WS（`l2Book` / `trades`）推。
 */
const OUTCOME_META = {
  outcomes: [
    {
      outcome: 7003,
      name: "Fixture",
      description: "",
      sideSpecs: [{ name: "Yes" }, { name: "No" }],
    },
  ],
  questions: [],
};
const YES_COIN = "#70030";
let subscriptions = new FakeSubscriptionClient();

type Level = readonly [px: string, sz: string];
const levels = (side: ReadonlyArray<Level>) => side.map(([px, sz]) => ({ px, sz, n: 1 }));

/** 分组盘口首帧（默认 sig:3 档位）。 */
async function pushGroupedBook(bids: ReadonlyArray<Level>, asks: ReadonlyArray<Level>, time = 1) {
  await waitFor(() =>
    expect(subscriptions.opened.some((key) => key.startsWith(`l2:${YES_COIN}:`))).toBe(true),
  );
  act(() =>
    subscriptions.pushRaw("l2", {
      s: { coin: YES_COIN, time, levels: [levels(bids), levels(asks)] },
    }),
  );
}

/** 未分组 Yes 簿（spread 口径）。 */
async function pushRawBook(bids: ReadonlyArray<Level>, asks: ReadonlyArray<Level>) {
  await waitFor(() => expect(subscriptions.opened).toContain(`l2Book:${YES_COIN}`));
  act(() =>
    subscriptions.push(
      "l2Book",
      { coin: YES_COIN },
      { coin: YES_COIN, time: 1, levels: [levels(bids), levels(asks)] },
    ),
  );
}

async function pushYesTrade() {
  await waitFor(() => expect(subscriptions.opened).toContain(`trades:${YES_COIN}`));
  act(() =>
    subscriptions.push("trades", { coin: YES_COIN }, [
      { coin: YES_COIN, px: "0.42", sz: "4", side: "B", hash: "0xtrade", time: 1 },
    ]),
  );
}

function render(ui: ReactElement) {
  const runtime = createTestOutcomeRuntime({
    subscriptions,
    info: { outcomeMeta: () => Promise.resolve(OUTCOME_META) },
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrap = (node: ReactElement) => (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider create={() => [bindRuntime(outcomeRuntimeSlot, runtime)]}>
        {node}
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
  const view = renderI18n(wrap(ui));
  return { ...view, rerender: (next: ReactElement) => view.rerender(wrap(next)) };
}

/** 等活跃市场解析（面板拿到市场名）。 */
async function ready() {
  await waitFor(() => expect(lastPanelProps()?.market.baseCoin).toBe("Fixture Yes"));
}

// 下单票走 outcome context 真 runtime（reducer / 回填 resolver 不 mock，ADR-0103 决策 8）。
const market = new OutcomeMarket({
  outcomeId: 7003,
  name: "Fixture",
  questionName: "Question",
  quoteToken: "USDC",
  szDecimals: OUTCOME_SZ_DECIMALS,
  minNotional: 10,
});
let release: () => void = () => undefined;

function mountTicket(): OutcomeOrderTicketController {
  const runtime = new OutcomeOrderTicketRuntime({
    identity: "fixture",
    writerReady: true,
    read: () => ({
      market,
      availableQuote: new BigNumber("100"),
      availableShares: { yes: new BigNumber("5"), no: new BigNumber(0) },
      mids: {},
    }),
    executor: createFakeOutcomeOrderExecutor(),
  });
  release = runtime.activate();
  mocks.ticket = runtime.controller;
  return runtime.controller;
}

function lastPanelProps() {
  return mocks.panel.mock.calls.at(-1)?.[0];
}

describe("OutcomeOrderBookView grouping adapter", () => {
  beforeEach(() => {
    // 宽屏（>= 1440）才沿用存储版式；窄窗恒为 tab（useEffectiveMarketPanelLayout）。
    Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
    subscriptions = new FakeSubscriptionClient();
    outcomeActiveStore.setState({ slug: "fixture-yes", intent: "push" });
    seedOutcomeOrderDraft({ sizeInput: "99", price: "0.777" });
    mountTicket();
    mocks.panel.mockClear();
    mocks.setLayout.mockClear();
    mocks.setSizeUnit.mockClear();
  });

  afterEach(() => release());

  it("renders a neutral unready control without fake or stale levels", async () => {
    render(<OutcomeOrderBookView />);
    await ready();
    expect(lastPanelProps()).toMatchObject({
      asks: [],
      bids: [],
      grouping: { options: [], selectedOptionId: undefined, disabled: true },
      layout: "stacked",
      sizeUnit: "base",
    });
    expect(
      (lastPanelProps() as { traderLinks?: unknown } | undefined)?.traderLinks,
    ).toBeUndefined();
    lastPanelProps()?.onSizeUnitChange("quote");
    lastPanelProps()?.onLayoutChange("large");
    expect(mocks.setSizeUnit).toHaveBeenCalledWith("quote");
    expect(mocks.setLayout).toHaveBeenCalledWith("large");
  });

  it("mirrors Yes liquidity for No while preserving grouping and row-click semantics", async () => {
    const view = render(<OutcomeOrderBookView />);
    await ready();
    await pushGroupedBook([["0.42", "2"]], [["0.44", "3"]]);
    await pushYesTrade();
    await waitFor(() => expect(lastPanelProps()?.trades).toHaveLength(1));
    expect(lastPanelProps()).toMatchObject({
      asks: [{ px: "0.44", sz: "3" }],
      bids: [{ px: "0.42", sz: "2" }],
      market: { baseCoin: "Fixture Yes" },
      trades: [{ coin: "#70030", px: "0.42", side: "buy" }],
      grouping: { selectedOptionId: "sig:3", disabled: false },
    });
    const yesOptions = lastPanelProps()?.grouping?.options;
    expect(yesOptions?.length).toBeGreaterThan(0);

    act(() => {
      outcomeOrderDraftTestDriver.dispatch({ type: "chooseOutcomeSide", outcomeSide: "no" });
    });
    view.rerender(<OutcomeOrderBookView />);
    expect(lastPanelProps()).toMatchObject({
      asks: [{ px: "0.58", sz: "2" }],
      bids: [{ px: "0.56", sz: "3" }],
      market: { baseCoin: "Fixture No" },
      trades: [{ coin: "#70031", px: "0.58", side: "sell" }],
      grouping: { options: yesOptions, selectedOptionId: "sig:3" },
    });
    act(() => {
      lastPanelProps()?.grouping?.onSelect("sig:3");
    });
    act(() => {
      lastPanelProps()?.onLevelClick?.({
        level: { px: "0.56", sz: "3", total: "3", totalQuote: "1.68" },
        side: "bid",
        column: "price",
        unit: "base",
      });
    });
    // 同档位再选是 no-op：仍是 sig:3，不重订。
    expect(lastPanelProps()?.grouping?.selectedOptionId).toBe("sig:3");
    expect(outcomeOrderDraftTestDriver.read()).toMatchObject({ outcomeSide: "no", price: "0.56" });
  });

  it("点 Size 列：ticket 同时拿到档位价与累计份额（夹到可下量）", async () => {
    render(<OutcomeOrderBookView />);
    await ready();
    await pushGroupedBook([["0.42", "2"]], [["0.5", "300"]]);
    await waitFor(() => expect(lastPanelProps()?.bids).toHaveLength(1));

    act(() => {
      lastPanelProps()?.onLevelClick?.({
        level: { px: "0.42", sz: "2", total: "2", totalQuote: "0.84" },
        side: "bid",
        column: "price",
        unit: "base",
      });
    });
    expect(outcomeOrderDraftTestDriver.read()).toMatchObject({ price: "0.42", sizeInput: "99" });

    act(() => {
      lastPanelProps()?.onLevelClick?.({
        level: { px: "0.5", sz: "300", total: "300", totalQuote: "150" },
        side: "ask",
        column: "size",
        unit: "quote",
      });
    });
    expect(outcomeOrderDraftTestDriver.read()).toMatchObject({
      orderType: "limit",
      orderBasis: "size",
      price: "0.5",
      sizeInput: "200",
    });
  });

  it("Spread 读取未分组同侧首档，粗分组与 Yes/No 切换保持各自中点口径", async () => {
    const view = render(<OutcomeOrderBookView />);
    await ready();
    await pushRawBook([["0.79", "2"]], [["0.919", "3"]]);
    await waitFor(() =>
      expect(lastPanelProps()?.spreadMetrics.spreadPct?.toFixed(3)).toBe("15.097"),
    );
    expect(lastPanelProps()?.spreadMetrics.spread?.toFixed()).toBe("0.129");
    const yesSpreadMetrics = lastPanelProps()?.spreadMetrics;
    // 分组盘口到了一帧粗档位：spread 仍只吃未分组簿。
    await pushGroupedBook([["0.7", "2"]], [["1", "3"]], 2);
    view.rerender(<OutcomeOrderBookView />);
    expect(lastPanelProps()?.spreadMetrics.spreadPct?.toFixed(3)).toBe("15.097");
    expect(lastPanelProps()?.spreadMetrics).toBe(yesSpreadMetrics);
    act(() => {
      outcomeOrderDraftTestDriver.dispatch({ type: "chooseOutcomeSide", outcomeSide: "no" });
    });
    view.rerender(<OutcomeOrderBookView />);
    expect(lastPanelProps()?.spreadMetrics.spreadPct?.toFixed(3)).toBe("88.660");
    expect(lastPanelProps()?.spreadMetrics).not.toBe(yesSpreadMetrics);
  });
});
