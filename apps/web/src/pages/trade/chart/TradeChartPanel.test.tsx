// @vitest-environment jsdom
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { perpsRuntimeSlot } from "@sigla/perps";
import { activePerpMarketStore, createTestPerpsRuntime } from "@sigla/perps/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";

import { act, cleanup, render, screen, waitFor } from "@/platform/i18n/renderWithI18n.fixture";

import { usePublishTradeBinding } from "../tradeSurfaceStore";
import { TradeChartPanel } from "./TradeChartPanel";

type FundingSeries = ReadonlyArray<{
  time: number;
  fundingRate: BigNumber;
  cumulativeFundingRate: BigNumber;
}>;

/**
 * 真 `useActiveCoin` / `useMarketFundingHistory` 跑在 fake perps runtime 上：活跃 coin 摆
 * `activePerpMarketStore`，市场 Funding 历史经 runtime 的 `marketFundingHistory` 加载器替身——
 * 返回 = 成功、reject = 失败（query 自带 retry: 1，约 1s 后才落 error）、永不 resolve = 加载中。
 */
const loadFunding = vi.fn<(coin: string, range: string) => Promise<FundingSeries>>();
const pending = () => new Promise<FundingSeries>(() => undefined);
const failing = () => Promise.reject(new Error("funding unavailable"));
/** 失败态要等 query 的一次自动重试（默认退避 1s）落定。 */
const ERROR_TIMEOUT = { timeout: 3000 };

function Providers({ children }: { readonly children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [
          bindRuntime(
            perpsRuntimeSlot,
            createTestPerpsRuntime({
              marketFundingHistory: (coin, range) => loadFunding(coin, range),
            }),
          ),
        ]}
      >
        {children}
      </RuntimeRegistryProvider>
    </QueryClientProvider>
  );
}

vi.mock("./TradeChartHost", () => ({
  TradeChartHost: () => <div data-testid="persistent-trading-view">TradingView</div>,
}));

let queryClient = new QueryClient();

beforeEach(() => {
  queryClient = new QueryClient();
  activePerpMarketStore.setState({ coin: "ETH", intent: "push" });
  loadFunding.mockImplementation(() => Promise.resolve([]));
});

afterEach(() => {
  cleanup();
  loadFunding.mockReset();
  queryClient.clear();
  vi.clearAllMocks();
});

const renderPanel = (ui: Parameters<typeof render>[0]) => render(ui, { wrapper: Providers });

function PerpChartAvailability({ canShowChart }: { readonly canShowChart: boolean }) {
  usePublishTradeBinding("perp", "ready", null, canShowChart);
  return null;
}

describe("TradeChartPanel", () => {
  it.each([
    { state: "loading", load: pending, text: "Loading" },
    { state: "error", load: failing, text: "Couldn't load funding data" },
    { state: "empty", load: () => Promise.resolve([]), text: "No funding data for this range" },
    {
      state: "success",
      load: () =>
        Promise.resolve([
          {
            time: 1,
            fundingRate: new BigNumber("0.1"),
            cumulativeFundingRate: new BigNumber("0.1"),
          },
        ]),
      text: null,
    },
  ])("Funding $state 常驻完整图例", async ({ load, text }) => {
    loadFunding.mockImplementation(load);
    renderPanel(<TradeChartPanel kind="perp" />);
    await userEvent.setup().click(screen.getByRole("tab", { name: "Funding" }));
    if (text !== null) expect(await screen.findByText(text, {}, ERROR_TIMEOUT)).toBeTruthy();
    else {
      await waitFor(() =>
        expect(document.querySelector(".recharts-responsive-container")).not.toBeNull(),
      );
    }
    expect(screen.getByText("Funding Rate")).toBeTruthy();
    expect(screen.getByText("Cumulative Funding Rate")).toBeTruthy();
  });

  it("正常 perp 挂图表", () => {
    renderPanel(
      <>
        <PerpChartAvailability canShowChart />
        <TradeChartPanel kind="perp" />
      </>,
    );

    expect(screen.getByTestId("persistent-trading-view")).toBeTruthy();
  });

  it("市场未解析时仍挂图表", () => {
    renderPanel(<TradeChartPanel kind="perp" />);

    expect(screen.getByTestId("persistent-trading-view")).toBeTruthy();
  });

  it("下架 perp 不挂图表，切 Funding 仍保留空白图表槽", async () => {
    const { container } = renderPanel(
      <>
        <PerpChartAvailability canShowChart={false} />
        <TradeChartPanel kind="perp" />
      </>,
    );

    expect(screen.queryByTestId("persistent-trading-view")).toBeNull();
    expect(container.querySelector("[data-chart-pane]")?.childElementCount).toBe(0);

    await userEvent.setup().click(screen.getByRole("tab", { name: "Funding" }));
    expect(screen.queryByTestId("funding-chart-panel")).toBeNull();
    expect(loadFunding).not.toHaveBeenCalled();
  });

  it("下架绑定件卸载后，未解析 perp 恢复图表", () => {
    const binding = renderPanel(<PerpChartAvailability canShowChart={false} />);
    renderPanel(<TradeChartPanel kind="perp" />);
    expect(screen.queryByTestId("persistent-trading-view")).toBeNull();

    binding.unmount();

    expect(screen.getByTestId("persistent-trading-view")).toBeTruthy();
  });

  it("默认显示 Chart，切 Funding 后保留同一个 TradingView 宿主节点", async () => {
    const user = userEvent.setup();
    renderPanel(<TradeChartPanel kind="perp" />);
    const chartHost = screen.getByTestId("persistent-trading-view");

    expect(screen.getByRole("tab", { name: "Chart" }).getAttribute("data-state")).toBe("active");
    expect(chartHost.closest("[data-chart-pane]")?.hasAttribute("hidden")).toBe(false);

    await user.click(screen.getByRole("tab", { name: "Funding" }));

    expect(screen.getByTestId("persistent-trading-view")).toBe(chartHost);
    expect(chartHost.closest("[data-chart-pane]")?.hasAttribute("hidden")).toBe(true);
    expect(screen.getByTestId("funding-chart-panel")).toBeTruthy();
    expect(await screen.findByText("No funding data for this range")).toBeTruthy();
  });

  it("默认选择 8h range，切换 1h 时请求完整的新 range preset", async () => {
    const user = userEvent.setup();
    renderPanel(<TradeChartPanel kind="perp" />);
    await user.click(screen.getByRole("tab", { name: "Funding" }));

    await waitFor(() => expect(loadFunding).toHaveBeenLastCalledWith("ETH", "8h"));
    expect(screen.getByRole("radio", { name: "8h" }).getAttribute("aria-checked")).toBe("true");
    await user.click(screen.getByRole("radio", { name: "1h" }));
    await waitFor(() => expect(loadFunding).toHaveBeenLastCalledWith("ETH", "1h"));
  });

  it("市场资金费历史自动重试期间显示 loading", async () => {
    // 首发失败后 query 自带的一次自动重试在退避中：isFetching 仍为 true。
    loadFunding.mockImplementation(failing);
    const user = userEvent.setup();
    renderPanel(<TradeChartPanel kind="perp" />);

    await user.click(screen.getByRole("tab", { name: "Funding" }));
    await waitFor(() => expect(loadFunding).toHaveBeenCalledTimes(1));

    expect(screen.getByText("Loading")).toBeTruthy();
    expect(screen.queryByText("Couldn't load funding data")).toBeNull();
  });

  it("市场资金费历史请求失败时显示不可用状态并允许重试", async () => {
    loadFunding.mockImplementation(failing);
    const user = userEvent.setup();
    renderPanel(<TradeChartPanel kind="perp" />);

    await user.click(screen.getByRole("tab", { name: "Funding" }));

    expect(await screen.findByText("Couldn't load funding data", {}, ERROR_TIMEOUT)).toBeTruthy();
    expect(screen.queryByText("No funding data for this range")).toBeNull();
    const attempts = loadFunding.mock.calls.length;
    loadFunding.mockImplementation(pending);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(loadFunding).toHaveBeenCalledTimes(attempts + 1));
  });

  it("手动重试期间只显示 loading，再次失败后仍可重试，成功恢复图表", async () => {
    const user = userEvent.setup();
    loadFunding.mockImplementation(failing);
    renderPanel(<TradeChartPanel kind="perp" />);
    await user.click(screen.getByRole("tab", { name: "Funding" }));
    await screen.findByText("Couldn't load funding data", {}, ERROR_TIMEOUT);

    // 手动重试：首发挂住 ⇒ 只显示 loading，错误与 Retry 都收起。
    let rejectRetry: (error: Error) => void = () => undefined;
    loadFunding.mockImplementationOnce(
      () =>
        new Promise<FundingSeries>((_resolve, reject) => {
          rejectRetry = reject;
        }),
    );
    const attempts = loadFunding.mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(loadFunding).toHaveBeenCalledTimes(attempts + 1));
    expect(screen.getByText("Loading")).toBeTruthy();
    expect(screen.queryByText("Couldn't load funding data")).toBeNull();
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();

    // 这次手动重试连同自动重试再失败 ⇒ 回到可重试的错误态。
    act(() => rejectRetry(new Error("funding unavailable")));
    await screen.findByText("Couldn't load funding data", {}, ERROR_TIMEOUT);

    loadFunding.mockImplementation(() =>
      Promise.resolve([
        {
          time: 1,
          fundingRate: new BigNumber("0.0001"),
          cumulativeFundingRate: new BigNumber("0.0001"),
        },
      ]),
    );
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect(document.querySelector(".recharts-responsive-container")).not.toBeNull(),
    );
    expect(screen.queryByText("Couldn't load funding data")).toBeNull();
  });

  it("切换 range 与 market 后 Retry 使用当前 query 实例", async () => {
    const user = userEvent.setup();
    loadFunding.mockImplementation(failing);
    const callsOf = (coin: string, range: string) =>
      loadFunding.mock.calls.filter(([c, r]) => c === coin && r === range).length;
    renderPanel(<TradeChartPanel kind="perp" />);
    await user.click(screen.getByRole("tab", { name: "Funding" }));
    await user.click(screen.getByRole("radio", { name: "1h" }));
    act(() => activePerpMarketStore.setState({ coin: "BTC", intent: "push" }));
    await user.click(screen.getByRole("radio", { name: "D" }));
    await user.click(screen.getByRole("radio", { name: "1h" }));
    await screen.findByText("Couldn't load funding data", {}, ERROR_TIMEOUT);

    const before = {
      btcOneHour: callsOf("BTC", "1h"),
      ethOneHour: callsOf("ETH", "1h"),
      ethEightHour: callsOf("ETH", "8h"),
    };
    loadFunding.mockImplementation(pending);
    await user.click(screen.getByRole("button", { name: "Retry" }));

    await waitFor(() => expect(callsOf("BTC", "1h")).toBe(before.btcOneHour + 1));
    expect(loadFunding).toHaveBeenLastCalledWith("BTC", "1h");
    expect(callsOf("ETH", "1h")).toBe(before.ethOneHour);
    expect(callsOf("ETH", "8h")).toBe(before.ethEightHour);
  });

  it("非 perp 市场只显示常驻 Chart，不显示 Funding 页签", () => {
    renderPanel(
      <>
        <PerpChartAvailability canShowChart={false} />
        <TradeChartPanel kind="spot" />
      </>,
    );

    expect(screen.getByTestId("persistent-trading-view")).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "Funding" })).toBeNull();
  });

  it("跨 kind 与 compact mode 保留同一个 TradingView 宿主节点", () => {
    const view = renderPanel(<TradeChartPanel kind="perp" />);
    const chartHost = screen.getByTestId("persistent-trading-view");

    view.rerender(<TradeChartPanel kind="perp" showFundingTabs={false} />);
    expect(screen.queryByRole("tab", { name: "Funding" })).toBeNull();
    view.rerender(<TradeChartPanel kind="spot" showFundingTabs={false} />);
    view.rerender(<TradeChartPanel kind="outcome" showFundingTabs={false} />);

    expect(screen.getByTestId("persistent-trading-view")).toBe(chartHost);
  });
});
