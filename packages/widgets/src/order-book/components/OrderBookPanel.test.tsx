// eslint-disable-next-line import-x/no-extraneous-dependencies -- test harness 初始化 @lingui/react 的 peer i18n 实例。
import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Address } from "@sigla/shared-kernel";
import type { MarketPanelLayout } from "@sigla/trade-settings";
import { TooltipProvider } from "@sigla/uikit/ui/tooltip";

import { OrderBookPanel, type OrderBookPanelProps } from "./OrderBookPanel";

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

/**
 * jsdom 没有 ResizeObserver。这个替身按被观察的节点回放高度——用来钉住
 * 「observer 必须跟着当前挂载的那个节点走」，而不是只在首帧读一次 ref。
 */
function installResizeObserver(getHeight: () => number): { notify: () => void } {
  const observed = new Set<{ element: Element; callback: ResizeObserverCallback }>();

  function FakeResizeObserver(this: ResizeObserver, callback: ResizeObserverCallback) {
    this.observe = (element: Element) => {
      observed.add({ element, callback });
      callback([{ contentRect: { height: getHeight() } } as ResizeObserverEntry], this);
    };
    this.unobserve = () => {
      // 被观察节点只在整个 observer 断开时清理，替身无需实现单节点退订。
    };
    this.disconnect = () => {
      for (const entry of observed) if (entry.callback === callback) observed.delete(entry);
    };
  }

  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  return {
    notify: () => {
      for (const entry of observed) {
        if (!entry.element.isConnected) continue;
        entry.callback(
          [{ contentRect: { height: getHeight() } } as ResizeObserverEntry],
          undefined as unknown as ResizeObserver,
        );
      }
    },
  };
}

function harness(
  layout: MarketPanelLayout = "tab",
  onLayoutChange = vi.fn(),
  tradesStatus: OrderBookPanelProps["tradesStatus"] = "loading",
  wideLayoutsDisabled = false,
  extra?: {
    readonly chat?: OrderBookPanelProps["chat"];
    readonly trades?: OrderBookPanelProps["trades"];
    readonly traderLinks?: {
      readonly getTraderHref: (address: Address) => string;
      readonly formatTraderAddress?: (address: Address) => string;
    };
  },
) {
  const props: OrderBookPanelProps = {
    spreadMetrics: { spread: null, spreadPct: null },
    asks: [],
    bids: [],
    market: {
      baseCoin: "ETH",
      quoteCoin: "USDC",
      formatOfficialPrice: String,
      formatSize: String,
      formatOrderBookQuoteValue: (value: BigNumber) => value.toFixed(),
    },
    grouping: { options: [], selectedOptionId: undefined, disabled: true, onSelect: vi.fn() },
    sizeUnit: "base",
    onSizeUnitChange: vi.fn(),
    trades: extra?.trades ?? [],
    ...(tradesStatus === undefined ? {} : { tradesStatus, onTradesRetry: vi.fn() }),
    getExplorerTxUrl: (hash) => hash,
    layout,
    onLayoutChange,
    wideLayoutsDisabled,
    ...(extra?.chat === undefined ? {} : { chat: extra.chat }),
  };

  return (
    <I18nProvider i18n={i18n}>
      <TooltipProvider>
        <OrderBookPanel
          {...props}
          {...(extra?.traderLinks === undefined ? {} : { traderLinks: extra.traderLinks })}
        />
      </TooltipProvider>
    </I18nProvider>
  );
}

function renderPanel(...args: Parameters<typeof harness>) {
  return render(harness(...args));
}

describe("OrderBookPanel layout", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("Tab 模式互斥显示且新实例回到 Order Book", () => {
    const first = renderPanel();
    expect(screen.getByTestId("pane-orderbook")).toBeTruthy();
    expect(screen.getByTestId("pane-trades").hasAttribute("hidden")).toBe(true);

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Trades" }), {
      button: 0,
      ctrlKey: false,
    });
    expect(screen.getByTestId("pane-orderbook").hasAttribute("hidden")).toBe(true);
    expect(screen.getByTestId("pane-trades")).toBeTruthy();

    first.unmount();
    renderPanel();
    expect(screen.getByTestId("pane-orderbook")).toBeTruthy();
    expect(screen.getByTestId("pane-trades").hasAttribute("hidden")).toBe(true);
  });

  it.each(["stacked", "large"] as const)("%s 模式同时显示 Order Book 与 Trades", (layout) => {
    renderPanel(layout);

    expect(screen.getByTestId("pane-orderbook")).toBeTruthy();
    expect(screen.getByTestId("pane-trades")).toBeTruthy();
  });

  it("Stacked fallback 对称展示 7+7，Large 保持 11+11", () => {
    const stacked = renderPanel("stacked");
    expect(screen.getAllByTestId("order-book-row")).toHaveLength(14);

    stacked.unmount();
    renderPanel("large");
    expect(screen.getAllByTestId("order-book-row")).toHaveLength(22);
  });

  it("Tab 档数随档位区实测高度对称减档，封顶 11 档（多余高度留空）", () => {
    let stackHeight = 573;
    const observer = installResizeObserver(() => stackHeight);

    renderPanel("tab");
    expect(screen.getAllByTestId("order-book-row")).toHaveLength(22);

    stackHeight = 273;
    act(() => observer.notify());
    expect(screen.getAllByTestId("order-book-row")).toHaveLength(10);

    stackHeight = 773;
    act(() => observer.notify());
    expect(screen.getAllByTestId("order-book-row")).toHaveLength(22);
  });

  it("Tab 起步再切 Stacked 也吃实测高度，且 resize 后跟着收放", () => {
    let panelHeight = 1_400;
    const observer = installResizeObserver(() => panelHeight);

    // 首帧是 Tab（默认版式）：此时非 Tab 子树还没挂，observer 必须等它挂上再建。
    const view = renderPanel("tab");
    view.rerender(harness("stacked"));
    expect(screen.getAllByTestId("order-book-row")).toHaveLength(22);

    // 回 Tab 再回 Stacked：observer 不许留在已卸载的旧节点上。
    view.rerender(harness("tab"));
    view.rerender(harness("stacked"));
    expect(screen.getAllByTestId("order-book-row")).toHaveLength(22);

    panelHeight = 680;
    act(() => observer.notify());
    expect(screen.getAllByTestId("order-book-row")).toHaveLength(14);
  });

  it("没有 chat 槽时只有 Order Book / Trades；给了 chat 才多一个 Chat 页签", () => {
    const first = renderPanel("tab");
    expect(screen.queryByTestId("tab-chat")).toBeNull();

    first.unmount();
    renderPanel("tab", vi.fn(), "loading", false, { chat: <div data-testid="chat-body" /> });
    expect(screen.getByTestId("tab-chat")).toBeTruthy();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Chat" }), {
      button: 0,
      ctrlKey: false,
    });
    expect(screen.getByTestId("pane-chat").hasAttribute("hidden")).toBe(false);
    expect(screen.getByTestId("chat-body")).toBeTruthy();
  });

  it("菜单仅提供三种模式，标记当前选择并支持键盘选择", () => {
    const onLayoutChange = vi.fn();
    renderPanel("tab", onLayoutChange);

    const trigger = screen.getByRole("button", { name: "Market panel layout" });
    fireEvent.keyDown(trigger, { key: "ArrowDown" });

    const options = screen.getAllByRole("menuitemradio");
    expect(options.map((option) => option.textContent)).toEqual(["Tab", "Stacked", "Large"]);
    expect(screen.getByRole("menuitemradio", { name: "Tab" }).getAttribute("aria-checked")).toBe(
      "true",
    );

    fireEvent.keyDown(screen.getByRole("menuitemradio", { name: "Tab" }), {
      key: "ArrowDown",
    });
    fireEvent.keyDown(screen.getByRole("menuitemradio", { name: "Stacked" }), { key: "Enter" });
    expect(onLayoutChange).toHaveBeenCalledWith("stacked");
  });

  it("窄窗（wideLayoutsDisabled）置灰 Stacked / Large 并给出原因，Tab 仍可选", () => {
    renderPanel("tab", vi.fn(), "loading", true);

    fireEvent.keyDown(screen.getByRole("button", { name: "Market panel layout" }), {
      key: "ArrowDown",
    });

    expect(
      screen.getByRole("menuitemradio", { name: "Stacked" }).getAttribute("aria-disabled"),
    ).toBe("true");
    expect(screen.getByRole("menuitemradio", { name: "Large" }).getAttribute("aria-disabled")).toBe(
      "true",
    );
    expect(
      screen.getByRole("menuitemradio", { name: "Tab" }).getAttribute("aria-disabled"),
    ).toBeNull();
    expect(screen.getByTestId("market-panel-layout-narrow-hint").textContent).toContain("1440px");
  });

  it.each([
    ["loading", "status", "Loading"],
    ["failed", "alert", "Something went wrong fetching this data."],
    ["empty", "status", "No data yet"],
  ] as const)("Trades %s 状态有可访问文案", (status, role, message) => {
    renderPanel("stacked", vi.fn(), status);
    expect(screen.getByRole(role).textContent).toContain(message);
  });

  it("内嵌成交列表转发壳注入的交易员链接端口", () => {
    const buyer = "0x1111111111111111111111111111111111111111" satisfies Address;
    renderPanel("stacked", vi.fn(), "ready", false, {
      trades: [
        {
          px: "28",
          sz: "12",
          side: "buy",
          hash: "0xrow",
          time: 1,
          buyer,
        },
      ],
      traderLinks: {
        getTraderHref: (address) => `/traders/${address}`,
        formatTraderAddress: (address) => address,
      },
    });
    expect(screen.getByRole("button", { name: "Open buyer or seller" })).toBeTruthy();
  });
});
