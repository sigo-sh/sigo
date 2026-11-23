// @vitest-environment jsdom
import { useEffect, type ReactNode } from "react";
import { act, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MarketKind } from "@sigla/shared-kernel";
import {
  resetTradeLayout,
  setCompactTradeTab,
  setTradeLayoutPaneSize,
} from "@sigla/trade-settings";

import { render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { ResponsiveTradeLayout } from "./ResponsiveTradeLayout";

// 默认高度随窗口高收缩（< 900）；jsdom 缺省 768，固定到 900 让既有断言走舒适高度档。
Object.defineProperty(window, "innerHeight", { configurable: true, value: 900 });

interface HarnessProps {
  readonly kind: MarketKind;
  readonly mode: "compact" | "desktop";
  readonly chart: ReactNode;
  readonly funding?: ReactNode;
}

function Harness({ kind, mode, chart, funding }: HarnessProps) {
  return (
    <ResponsiveTradeLayout
      kind={kind}
      mode={mode}
      isTradeFormOnRight
      marketPanelLayout="tab"
      slots={{
        favoriteBar: <div>favorite</div>,
        header: <div>header</div>,
        market: <div>market panel</div>,
        form: <div>form panel</div>,
        account: <div>account panel</div>,
        positions: <div>positions panel</div>,
        chart,
      }}
      compact={{
        header: <div>{kind} compact header</div>,
        market: <div>compact market</div>,
        trades: <div>compact trades</div>,
        funding,
        orderBar: <div data-testid="compact-order-bar" />,
      }}
    />
  );
}

describe("ResponsiveTradeLayout", () => {
  afterEach(() => {
    act(() => {
      resetTradeLayout();
      // compact 页签选择持久化（SIGLA-2319）：用例之间回到默认 Chart。
      setCompactTradeTab("chart");
    });
  });

  it("跨 responsive mode 与 market kind 保持同一份 chart DOM", () => {
    const onChartUnmount = vi.fn();

    function ResidentChart() {
      useEffect(
        () => () => {
          onChartUnmount();
        },
        [],
      );
      return <div data-testid="resident-chart">chart</div>;
    }

    const chart = <ResidentChart />;
    const view = render(<Harness kind="perp" mode="desktop" chart={chart} />);
    const chartHost = screen.getByTestId("resident-chart");

    view.rerender(<Harness kind="perp" mode="compact" chart={chart} />);
    expect(screen.getByTestId("responsive-trade-layout").dataset["layoutMode"]).toBe("compact");

    view.rerender(<Harness kind="spot" mode="compact" chart={chart} />);
    view.rerender(<Harness kind="outcome" mode="compact" chart={chart} />);
    view.rerender(<Harness kind="spot" mode="desktop" chart={chart} />);

    expect(screen.getByTestId("resident-chart")).toBe(chartHost);
    expect(onChartUnmount).not.toHaveBeenCalled();
  });

  it("perps compact 保留页面 chrome 与完整下单入口", () => {
    render(<Harness kind="perp" mode="compact" chart={<div>chart</div>} />);

    expect(screen.getByText("perp compact header")).toBeTruthy();
    expect(screen.getByTestId("trade-positions-panel")).toBeTruthy();
    expect(screen.getByTestId("compact-order-bar")).toBeTruthy();
  });

  it("perp compact 页签依次为 Chart、Order Book、Trades、Funding", () => {
    render(<Harness kind="perp" mode="compact" chart={<div>chart</div>} />);

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "Chart",
      "Order Book",
      "Trades",
      "Funding",
    ]);
  });

  it.each(["spot", "outcome"] as const)("%s compact 不提供 Funding", (kind) => {
    render(<Harness kind={kind} mode="compact" chart={<div>chart</div>} />);

    expect(screen.queryByTestId("compact-tab-funding")).toBeNull();
    expect(screen.queryByTestId("funding-chart-panel")).toBeNull();
  });

  it("Funding 仅选中时挂载，切币保留实例，离开页签或切非 perp/desktop 释放", async () => {
    const user = userEvent.setup();
    const onMount = vi.fn();
    const onUnmount = vi.fn();
    const onChartUnmount = vi.fn();
    function Funding({ coin }: { readonly coin: string }) {
      useEffect(() => {
        onMount();
        return () => onUnmount();
      }, []);
      return <div data-testid="funding-content">{coin}</div>;
    }
    function Chart() {
      useEffect(() => () => onChartUnmount(), []);
      return <div data-testid="resident-chart">chart</div>;
    }
    const chart = <Chart />;
    const view = render(
      <Harness kind="perp" mode="compact" chart={chart} funding={<Funding coin="ETH" />} />,
    );
    const chartHost = screen.getByTestId("resident-chart");
    expect(onMount).not.toHaveBeenCalled();
    await user.click(screen.getByTestId("compact-tab-funding"));
    const fundingHost = screen.getByTestId("funding-content");
    expect(onMount).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("funding-chart-panel").textContent).toBe("ETH");

    view.rerender(
      <Harness kind="perp" mode="compact" chart={chart} funding={<Funding coin="xyz:TSLA" />} />,
    );
    expect(screen.getByTestId("compact-tab-funding").getAttribute("data-state")).toBe("active");
    expect(screen.getByTestId("funding-content")).toBe(fundingHost);
    expect(fundingHost.textContent).toBe("xyz:TSLA");
    expect(onMount).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("compact-tab-chart"));
    expect(onUnmount).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("funding-content")).toBeNull();
    await user.click(screen.getByTestId("compact-tab-funding"));
    view.rerender(
      <Harness kind="spot" mode="compact" chart={chart} funding={<Funding coin="ETH" />} />,
    );
    expect(screen.getByTestId("compact-tab-chart").getAttribute("data-state")).toBe("active");
    expect(screen.queryByTestId("funding-content")).toBeNull();
    view.rerender(
      <Harness kind="outcome" mode="compact" chart={chart} funding={<Funding coin="ETH" />} />,
    );
    expect(screen.queryByTestId("funding-content")).toBeNull();
    view.rerender(
      <Harness kind="perp" mode="desktop" chart={chart} funding={<Funding coin="ETH" />} />,
    );
    expect(screen.queryByTestId("compact-tab-funding")).toBeNull();
    expect(screen.queryByTestId("funding-content")).toBeNull();
    expect(onMount).toHaveBeenCalledTimes(2);
    expect(onUnmount).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("resident-chart")).toBe(chartHost);
    expect(onChartUnmount).not.toHaveBeenCalled();
  });

  it("spot mobile 的 Trade tab 保留 400px 可滚动表单承载", async () => {
    const user = userEvent.setup();
    render(<Harness kind="spot" mode="compact" chart={<div>chart</div>} />);

    await user.click(screen.getByTestId("mobile-spot-tab-trade"));

    const formRegion = screen.getByText("form panel").parentElement;
    expect(formRegion?.className).toContain("h-100");
    expect(formRegion?.className).toContain("overflow-y-auto");
    expect(screen.getByTestId("trade-positions-panel").className).not.toContain("-mt-0.75");
  });

  it("outcome compact 渲染 Chart / Order Book / Trade 页签、下单区与账户区，无占位卡", async () => {
    const user = userEvent.setup();
    render(<Harness kind="outcome" mode="compact" chart={<div>chart</div>} />);

    expect(screen.queryByText(/coming soon/i)).toBeNull();
    expect(screen.getByTestId("compact-tab-chart")).toBeTruthy();
    expect(screen.getByTestId("compact-tab-orderbook")).toBeTruthy();
    expect(screen.getByTestId("trade-positions-panel").className).not.toContain("hidden");
    expect(screen.getByText("form panel").parentElement?.classList.contains("hidden")).toBe(true);

    await user.click(screen.getByTestId("mobile-outcome-tab-trade"));
    expect(screen.getByText("form panel").parentElement?.classList.contains("hidden")).toBe(false);
  });

  it("spot compact 可进入 Trades，且独立保留 Order Book 与 Trade 页签", async () => {
    const user = userEvent.setup();
    render(<Harness kind="spot" mode="compact" chart={<div>chart</div>} />);

    await user.click(screen.getByTestId("compact-tab-trades"));
    expect(screen.getByText("compact trades").parentElement?.classList.contains("hidden")).toBe(
      false,
    );
    expect(screen.getByTestId("compact-tab-trades").getAttribute("data-state")).toBe("active");
    expect(screen.getByTestId("compact-tab-orderbook")).toBeTruthy();
    await user.click(screen.getByTestId("mobile-spot-tab-trade"));
    expect(screen.getByText("form panel").parentElement?.classList.contains("hidden")).toBe(false);
  });

  it("桌面左右列独立，拖拽高度不再通过共享 grid 行影响右侧", () => {
    render(<Harness kind="perp" mode="desktop" chart={<div>chart</div>} />);

    const layout = screen.getByTestId("responsive-trade-layout");
    expect(layout.style.gridTemplateRows).toBe("");
    expect(screen.getByTestId("trade-left-column")).toBeTruthy();
    expect(screen.getByTestId("trade-right-column")).toBeTruthy();
    // 两列共用一条内容地板（默认 675 + 底部面板 300 + 1px 发丝线），持仓区 / 账户区不再各挂 min-height。
    expect(layout.style.minHeight).toBe("calc(976px)");
    expect(screen.getByTestId("trade-positions-panel").style.minHeight).toBe("");
    // 面板不得按内容撑高（min-height:auto），长表要在面板内自滚。
    expect(screen.getByTestId("trade-positions-panel").className).toContain("min-h-0");
    expect(screen.getByTestId("trade-form-panel").style.height).not.toBe("");
    expect(screen.getByTestId("trade-account-slot").className).toContain("flex-1");
    expect(screen.getByTestId("trade-right-column").className).toContain("overflow-visible");
    expect(screen.getByRole("button", { name: "Resize form panel" })).toBeTruthy();
  });

  it.each(["desktop", "compact"] as const)(
    "%s：pane 平铺于 --border 底色上，1px 间隙即发丝线，无外边距",
    (mode) => {
      render(<Harness kind="perp" mode={mode} chart={<div>chart</div>} />);

      const classes = screen.getByTestId("responsive-trade-layout").className.split(/\s+/);
      expect(classes).toContain("bg-border");
      expect(classes).toContain("gap-px");
      expect(classes.filter((c) => /^(p|pb|gap)-shell-gap$/.test(c))).toEqual([]);
    },
  );

  it("拖拽柄命中区 = --shell-gap，中心跨在发丝线上；盘口面板 overflow-hidden 故收在内侧半宽", () => {
    render(<Harness kind="perp" mode="desktop" chart={<div>chart</div>} />);

    const centered = ["Resize chart panel", "Resize form panel", "Resize order form"];
    for (const name of centered) {
      expect(screen.getByRole("button", { name }).className).toContain(
        "calc(var(--shell-gap)/2+0.5px)",
      );
    }
    const market = screen.getByRole("button", { name: "Resize market panel" }).className;
    expect(market).toContain("left-0");
    expect(market).toContain("w-[calc(var(--shell-gap)/2)]");
  });

  it.each([
    ["chart 行更高", "chartPaneHeight"],
    ["下单区更高", "orderFormPaneHeight"],
  ] as const)("%s时两列内容地板取较高者，持仓区与账户区底边对齐", (_, pane) => {
    setTradeLayoutPaneSize(pane, "741px");
    render(<Harness kind="perp" mode="desktop" chart={<div>chart</div>} />);

    expect(screen.getByTestId("responsive-trade-layout").style.minHeight).toBe("calc(1042px)");
  });

  it("首次打开（无记忆）下单区与 chart 行同高，两列上沿对齐", () => {
    render(<Harness kind="perp" mode="desktop" chart={<div>chart</div>} />);

    const chartPanel = screen.getByTestId("trade-left-column").firstElementChild as HTMLElement;
    expect(chartPanel.style.height).toBe("675px");
    expect(screen.getByTestId("trade-form-panel").style.height).toBe("675px");
  });

  it("拖拽左侧分隔线时只更新左侧 chart/positions，高度不改右侧列", () => {
    render(<Harness kind="perp" mode="desktop" chart={<div>chart</div>} />);

    const chartPanel = screen.getByTestId("trade-left-column").firstElementChild as HTMLElement;
    Object.defineProperty(chartPanel, "clientHeight", { configurable: true, value: 630 });
    const handle = screen.getByRole("button", { name: "Resize chart panel" });
    const formPanel = screen.getByTestId("trade-form-panel");
    const initialChartHeight = chartPanel.style.height;
    const initialFormHeight = formPanel.style.height;

    fireEvent.mouseDown(handle, { clientY: 100 });
    fireEvent.mouseMove(document, { clientY: 160 });

    expect(chartPanel.style.height).not.toBe(initialChartHeight);
    expect(formPanel.style.height).toBe(initialFormHeight);
  });

  it("拖拽右侧分隔线时只更新右侧 form/account，高度不改左侧列", () => {
    render(<Harness kind="perp" mode="desktop" chart={<div>chart</div>} />);

    const formPanel = screen.getByTestId("trade-form-panel");
    Object.defineProperty(formPanel, "clientHeight", { configurable: true, value: 630 });
    const handle = screen.getByRole("button", { name: "Resize form panel" });
    const chartPanel = screen.getByTestId("trade-left-column").firstElementChild as HTMLElement;
    const initialFormHeight = formPanel.style.height;
    const initialChartHeight = chartPanel.style.height;

    fireEvent.mouseDown(handle, { clientY: 100 });
    fireEvent.mouseMove(document, { clientY: 160 });

    expect(formPanel.style.height).not.toBe(initialFormHeight);
    expect(chartPanel.style.height).toBe(initialChartHeight);
  });

  it("拖拽松手把尺寸记进 store；Reset layout 后已挂载的布局立即回默认", () => {
    render(<Harness kind="perp" mode="desktop" chart={<div>chart</div>} />);

    const chartPanel = screen.getByTestId("trade-left-column").firstElementChild as HTMLElement;
    const formPanel = screen.getByTestId("trade-form-panel");
    Object.defineProperty(chartPanel, "clientHeight", { configurable: true, value: 675 });
    Object.defineProperty(formPanel, "clientHeight", { configurable: true, value: 675 });

    fireEvent.mouseDown(screen.getByRole("button", { name: "Resize chart panel" }), {
      clientY: 100,
    });
    fireEvent.mouseMove(document, { clientY: 166 });
    fireEvent.mouseUp(document);
    fireEvent.mouseDown(screen.getByRole("button", { name: "Resize form panel" }), {
      clientY: 100,
    });
    fireEvent.mouseMove(document, { clientY: 50 });
    fireEvent.mouseUp(document);

    expect(chartPanel.style.height).toBe("741px");
    expect(formPanel.style.height).toBe("625px");

    act(() => resetTradeLayout());

    expect(chartPanel.style.height).toBe("675px");
    expect(formPanel.style.height).toBe("675px");
    expect(screen.getByTestId("responsive-trade-layout").style.minHeight).toBe("calc(976px)");
  });

  it.each(["stacked", "large"] as const)("桌面 %s market panel 受 chart row 高度约束", (layout) => {
    render(
      <ResponsiveTradeLayout
        kind="perp"
        mode="desktop"
        isTradeFormOnRight
        marketPanelLayout={layout}
        slots={{
          favoriteBar: <div>favorite</div>,
          chart: <div>chart</div>,
          market: <div>market</div>,
        }}
        compact={{}}
      />,
    );

    const panel = screen.getByTestId("trade-market-panel");
    expect(panel.className).toContain("min-h-0");
    expect(panel.className).toContain("overflow-hidden");
  });
});
