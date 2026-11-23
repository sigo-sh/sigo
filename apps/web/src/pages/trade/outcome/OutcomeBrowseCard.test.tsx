import BigNumber from "bignumber.js";
import { describe, expect, it, vi } from "vitest";

import type { OutcomeCard, StandaloneOutcome } from "@sigla/outcome";
import { projectOutcomeCard } from "@sigla/outcome/testing";

import { fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { OutcomeBrowseCard } from "./OutcomeBrowseCard";

function createCard(volumes: { readonly yes?: string; readonly no?: string } = {}): OutcomeCard {
  const market: StandaloneOutcome = {
    identity: { kind: "standalone", outcomeId: 1412 },
    outcomeId: 1412,
    name: "BTC price range on October 10 at 2:00 PM?",
    category: "economics",
    subCategory: undefined,
    icon: { kind: "category", category: "economics", subCategory: undefined },
    settlementDetails: {
      kind: "unavailable",
      title: "BTC price range on October 10 at 2:00 PM?",
    },
    searchKeywords: [],
    slots: [
      {
        outcomeId: 1412,
        name: "BTC price range",
        yesCoin: "#14120",
        yesChance: new BigNumber("0.25"),
        noChance: new BigNumber("0.75"),
        volume24h: new BigNumber(volumes.yes ?? 0),
        noVolume24h: new BigNumber(volumes.no ?? 0),
        quoteToken: "USDC",
        sides: [
          { binarySide: 0, side: "yes", token: 14120, label: "Yes" },
          { binarySide: 1, side: "no", token: 14121, label: "No" },
        ],
        sideSlugs: ["btc-price-range-yes", "btc-price-range-no"],
      },
    ],
    openInterest: new BigNumber(0),
    firstYesCoin: "#14120",
  };

  const card = projectOutcomeCard(market);
  if (card === null) throw new Error("expected an active outcome card");
  return card;
}

describe("OutcomeBrowseCard", () => {
  it("标题真链接覆盖卡片，概率链接保持在上层并保留各自落点", () => {
    const card = createCard();
    const onOpenOutcome = vi.fn();
    render(<OutcomeBrowseCard card={card} onOpenOutcome={onOpenOutcome} />);

    const article = screen.getByRole("article");
    expect(article.classList.contains("relative")).toBe(true);
    expect(article.classList.contains("cursor-pointer")).toBe(true);

    const titleLink = screen.getByRole("link", { name: card.title });
    expect(titleLink.getAttribute("href")).toMatch(/\/trade\/btc-price-range-yes$/);
    expect(titleLink.classList.contains("after:absolute")).toBe(true);
    expect(titleLink.classList.contains("after:inset-0")).toBe(true);
    expect(titleLink.classList.contains("after:content-['']")).toBe(true);

    const metaClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      metaKey: true,
    });
    titleLink.dispatchEvent(metaClick);
    expect(metaClick.defaultPrevented).toBe(false);
    expect(onOpenOutcome).not.toHaveBeenCalled();

    const controlClick = new MouseEvent("click", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
    });
    titleLink.dispatchEvent(controlClick);
    expect(controlClick.defaultPrevented).toBe(false);
    expect(onOpenOutcome).not.toHaveBeenCalled();

    const plainClick = new MouseEvent("click", { bubbles: true, cancelable: true });
    titleLink.dispatchEvent(plainClick);
    expect(plainClick.defaultPrevented).toBe(true);
    expect(onOpenOutcome).toHaveBeenCalledWith("btc-price-range-yes");

    const sideOneLink = screen.getByRole("link", { name: "No 75%" });
    expect(sideOneLink.getAttribute("href")).toMatch(/\/trade\/btc-price-range-no$/);
    expect(sideOneLink.classList.contains("relative")).toBe(true);
    expect(sideOneLink.classList.contains("z-10")).toBe(true);
    fireEvent.click(sideOneLink);
    expect(onOpenOutcome).toHaveBeenLastCalledWith("btc-price-range-no");
  });

  it("窄 feed：buildHref 改落点、categoryLabel 渲染分类小标签（SIGLA-1361）", () => {
    const card = createCard();
    const onOpenOutcome = vi.fn();
    render(
      <OutcomeBrowseCard
        card={card}
        onOpenOutcome={onOpenOutcome}
        buildHref={(slug) => `/outcomes/${slug}`}
        categoryLabel="Economics"
      />,
    );

    expect(screen.getByText("Economics")).toBeTruthy();
    const titleLink = screen.getByRole("link", { name: card.title });
    expect(titleLink.getAttribute("href")).toMatch(/\/outcomes\/btc-price-range-yes$/);

    const sideOneLink = screen.getByRole("link", { name: "No 75%" });
    expect(sideOneLink.getAttribute("href")).toMatch(/\/outcomes\/btc-price-range-no$/);
  });

  it("没有首行时卡片不显示 pointer 且没有链接", () => {
    const card = { ...createCard(), rows: [] };
    render(<OutcomeBrowseCard card={card} onOpenOutcome={vi.fn()} />);

    expect(screen.getByRole("article").classList.contains("cursor-pointer")).toBe(false);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByRole("heading", { level: 3 }).textContent).toBe(card.title);
  });

  it("成交量用全部结果两侧合计：side 0 无量也不显示 $0（SIGLA-2175）", () => {
    render(
      <OutcomeBrowseCard card={createCard({ yes: "0", no: "1875" })} onOpenOutcome={vi.fn()} />,
    );

    expect(screen.getByText(/\$1,875 24h Volume/)).toBeTruthy();
    expect(screen.queryByText(/\$0 24h Volume/)).toBeNull();
  });
});
