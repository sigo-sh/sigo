// @vitest-environment jsdom
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { cleanup, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { MarketSelectorTabs } from "./MarketSelectorTabs";
import { outcomeRow, perpRow, selectionOf, spotRow } from "./selectorRow.fixture";
import { visibleMainTabs } from "./useSymbolSelector";

afterEach(cleanup);

describe("MarketSelectorTabs", () => {
  it("6 个一级 tab 按固定顺序，Favorites 常驻带计数；TradFi 只列有市场的子类", async () => {
    const onMainTabChange = vi.fn();
    const onSubTabChange = vi.fn();
    const rows = [
      perpRow("BTC"),
      perpRow("xyz:OURA", { dex: "xyz" }),
      outcomeRow("Q", { isFavorite: true }),
    ];
    render(
      <MarketSelectorTabs
        selection={selectionOf(rows, { mainTab: "tradfi" })}
        mainTab="tradfi"
        spotQuoteLabels={new Map()}
        visibleTabs={visibleMainTabs(true)}
        onMainTabChange={onMainTabChange}
        onSubTabChange={onSubTabChange}
      />,
    );

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "★ Favorites (1)",
      "All",
      "Crypto",
      "TradFi",
      "Spot",
      "Outcome",
      "All",
      "Pre-IPO",
    ]);

    await userEvent.click(screen.getByTestId("market-tab-crypto"));
    expect(onMainTabChange).toHaveBeenCalledWith("crypto");
    await userEvent.click(screen.getByTestId("market-subtab-tradfi-preipo"));
    expect(onSubTabChange).toHaveBeenCalledWith("tradfi", "preipo");
  });

  it("Outcome 不可用时不渲染该 tab；All / Favorites 没有子类栏", () => {
    render(
      <MarketSelectorTabs
        selection={selectionOf([perpRow("BTC")], { mainTab: "all" })}
        mainTab="all"
        spotQuoteLabels={new Map()}
        visibleTabs={visibleMainTabs(false)}
        onMainTabChange={vi.fn()}
        onSubTabChange={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("market-tab-outcome")).toBeNull();
    expect(screen.getAllByRole("tab")).toHaveLength(5);
  });

  it("Spot 计价币 chip：键是 L1 名（USDT0），文案走显示名（USDT）", async () => {
    const onSubTabChange = vi.fn();
    render(
      <MarketSelectorTabs
        selection={selectionOf([spotRow("HYPE", "USDC"), spotRow("HYPE", "USDT0", "USDT")], {
          mainTab: "spot",
        })}
        spotQuoteLabels={
          new Map([
            ["USDC", "USDC"],
            ["USDT0", "USDT"],
          ])
        }
        mainTab="spot"
        visibleTabs={visibleMainTabs(true)}
        onMainTabChange={vi.fn()}
        onSubTabChange={onSubTabChange}
      />,
    );

    expect(screen.getByTestId("market-subtab-spot-USDT0").textContent).toBe("USDT");
    expect(screen.getByTestId("market-subtab-spot-USDC").textContent).toBe("USDC");
    await userEvent.click(screen.getByTestId("market-subtab-spot-USDT0"));
    expect(onSubTabChange).toHaveBeenCalledWith("spot", "USDT0");
  });

  it("全局搜索态：tab 栏换成「搜索全部 · N 条」", () => {
    render(
      <MarketSelectorTabs
        selection={selectionOf([perpRow("BTC"), perpRow("ETH")], { mainTab: "tradfi" }, "btc")}
        mainTab="tradfi"
        spotQuoteLabels={new Map()}
        visibleTabs={visibleMainTabs(true)}
        onMainTabChange={vi.fn()}
        onSubTabChange={vi.fn()}
      />,
    );

    expect(screen.queryAllByRole("tab")).toHaveLength(0);
    expect(screen.getByTestId("market-search-scope").textContent).toBe("Search all · 1 result");
  });
});
