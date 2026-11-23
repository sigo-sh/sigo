import type { ReactElement } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import userEvent from "@testing-library/user-event";
import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import { outcomeRuntimeSlot, type OutcomeQuestion } from "@sigla/outcome";
import { createTestOutcomeRuntime } from "@sigla/outcome/testing";
import { bindRuntime, RuntimeRegistryProvider } from "@sigla/runtime-registry";

import { render as renderI18n, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { OutcomeDetailPage } from "./OutcomeDetailPage";

/** 概率图走真 hook：fake runtime 的 candle 快照不返回（图停在加载态），本测只看页面骨架与导航。 */
function render(ui: ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return renderI18n(
    <QueryClientProvider client={queryClient}>
      <RuntimeRegistryProvider
        create={() => [bindRuntime(outcomeRuntimeSlot, createTestOutcomeRuntime())]}
      >
        {ui}
      </RuntimeRegistryProvider>
    </QueryClientProvider>,
  );
}

function market(): OutcomeQuestion {
  return {
    identity: { kind: "question", questionId: 42 },
    questionId: 42,
    fallbackOutcomeId: 420000,
    name: "2026 World Series Winner",
    category: "sports",
    subCategory: undefined,
    icon: undefined,
    settlementDetails: {
      kind: "available",
      title: "2026 World Series Winner",
      summary: "Resolves to the team that wins the World Series.",
      rules: [{ label: "resolution", description: "Settles on the final game result." }],
      sideLabels: [],
      conclusion: undefined,
    },
    searchKeywords: [],
    slots: [
      {
        outcomeId: 421,
        name: "Dodgers",
        yesCoin: "#4210",
        yesChance: new BigNumber("0.6"),
        noChance: new BigNumber("0.4"),
        volume24h: new BigNumber("10"),
        noVolume24h: new BigNumber("5"),
        quoteToken: "USDC",
        sides: [
          { binarySide: 0, side: "yes", token: 4210, label: "Yes" },
          { binarySide: 1, side: "no", token: 4211, label: "No" },
        ],
        sideSlugs: ["out:dodgers-yes", "out:dodgers-no"],
      },
      {
        outcomeId: 422,
        name: "Yankees",
        yesCoin: "#4220",
        yesChance: new BigNumber("0.3"),
        noChance: new BigNumber("0.7"),
        volume24h: new BigNumber("2"),
        noVolume24h: new BigNumber("1"),
        quoteToken: "USDC",
        sides: [
          { binarySide: 0, side: "yes", token: 4220, label: "Yes" },
          { binarySide: 1, side: "no", token: 4221, label: "No" },
        ],
        sideSlugs: ["out:yankees-yes", "out:yankees-no"],
      },
    ],
    openInterest: new BigNumber(0),
    firstYesCoin: "#4210",
  };
}

describe("OutcomeDetailPage", () => {
  it("面包屑 Outcomes > 分类，标题，逐 slot 一行（结果名 + 24h Vol + Yes%/No% 按钮）", async () => {
    const user = userEvent.setup();
    const onOpenOutcome = vi.fn();
    const onBackToList = vi.fn();

    render(
      <OutcomeDetailPage
        market={market()}
        onOpenOutcome={onOpenOutcome}
        onBackToList={onBackToList}
      />,
    );

    expect(screen.getByRole("heading", { name: "2026 World Series Winner" })).toBeDefined();
    expect(screen.getByText("Sports")).toBeDefined();

    await user.click(screen.getByRole("button", { name: "Outcomes" }));
    expect(onBackToList).toHaveBeenCalledTimes(1);

    expect(screen.getByText("Dodgers")).toBeDefined();
    expect(screen.getByText("$15 24h Vol")).toBeDefined();

    const yesLink = screen.getByRole("link", { name: "Yes 60%" });
    expect(yesLink.getAttribute("href")).toBe("/en-US/trade/out:dodgers-yes");
    await user.click(yesLink);
    expect(onOpenOutcome).toHaveBeenLastCalledWith("out:dodgers-yes");

    const noLink = screen.getByRole("link", { name: "No 40%" });
    expect(noLink.getAttribute("href")).toBe("/en-US/trade/out:dodgers-no");
    await user.click(noLink);
    expect(onOpenOutcome).toHaveBeenLastCalledWith("out:dodgers-no");
  });

  it("Details 默认收起，点开才显示结算规则；unavailable 市场显示占位文案", async () => {
    const user = userEvent.setup();
    render(<OutcomeDetailPage market={market()} onOpenOutcome={vi.fn()} onBackToList={vi.fn()} />);

    expect(screen.queryByText("Settles on the final game result.")).toBeNull();
    await user.click(screen.getByRole("button", { name: /Details/ }));
    expect(screen.getByText("Settles on the final game result.")).toBeDefined();
  });

  it("结算详情 unavailable 时展开后显示占位文案", async () => {
    const user = userEvent.setup();
    const unavailableMarket: OutcomeQuestion = {
      ...market(),
      settlementDetails: { kind: "unavailable", title: "2026 World Series Winner" },
    };

    render(
      <OutcomeDetailPage
        market={unavailableMarket}
        onOpenOutcome={vi.fn()}
        onBackToList={vi.fn()}
      />,
    );

    await user.click(screen.getByRole("button", { name: /Details/ }));
    expect(screen.getByText("Settlement details are unavailable for this market.")).toBeDefined();
  });
});
