// @vitest-environment jsdom
import BigNumber from "bignumber.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { OutcomeCard, OutcomeCategory, StandaloneOutcome } from "@sigla/outcome";
import { projectOutcomeCard } from "@sigla/outcome/testing";

import { cleanup, fireEvent, render, screen } from "@/platform/i18n/renderWithI18n.fixture";

import { MarketsOutcomes } from "./MarketsOutcomes";

vi.mock("@/platform/routing/useNavigate", () => ({ useNavigate: () => () => undefined }));
vi.mock("@/platform/trade/useTradeLayoutMode", () => ({
  PERP_COMPACT_MAX_WIDTH: 1000,
  useIsViewportAtMost: () => false,
}));

const NOW = Date.parse("2026-11-09T12:00:00Z");

function makeCard({
  outcomeId,
  name,
  category,
  volume,
  settlesAt,
}: {
  outcomeId: number;
  name: string;
  category: OutcomeCategory;
  volume: string;
  settlesAt?: number;
}): OutcomeCard {
  const market: StandaloneOutcome = {
    identity: { kind: "standalone", outcomeId },
    outcomeId,
    name,
    category,
    subCategory: undefined,
    icon: undefined,
    ...(settlesAt === undefined ? {} : { settlesAt }),
    searchKeywords: [],
    settlementDetails: { kind: "unavailable", title: name },
    slots: [
      {
        outcomeId,
        name,
        yesCoin: `#${String(outcomeId * 10)}`,
        yesChance: new BigNumber("0.25"),
        noChance: new BigNumber("0.75"),
        volume24h: new BigNumber(volume),
        noVolume24h: new BigNumber(0),
        quoteToken: "USDC",
        sides: [
          { binarySide: 0, side: "yes", token: outcomeId * 10, label: "Yes" },
          { binarySide: 1, side: "no", token: outcomeId * 10 + 1, label: "No" },
        ],
        sideSlugs: [`${String(outcomeId)}-yes`, `${String(outcomeId)}-no`],
      },
    ],
    openInterest: new BigNumber(0),
    firstYesCoin: `#${String(outcomeId * 10)}`,
  };
  const card = projectOutcomeCard(market);
  if (card === null) throw new Error("expected an active outcome card");
  return card;
}

function renderGrid(cards: ReadonlyArray<OutcomeCard>, query = "") {
  return render(
    <MarketsOutcomes
      cards={cards}
      query={query}
      isLoading={false}
      isError={false}
      onRetry={() => undefined}
    />,
  );
}

const CRYPTO = makeCard({
  outcomeId: 2001,
  name: "BTC above 100k",
  category: "crypto",
  volume: "500",
});
const ECONOMICS = makeCard({
  outcomeId: 2002,
  name: "Fed cuts rates",
  category: "economics",
  volume: "300",
});
const EMPTY = makeCard({
  outcomeId: 2003,
  name: "Zero volume market",
  category: "crypto",
  volume: "0",
});
const ENDING_SOON = makeCard({
  outcomeId: 2004,
  name: "ETH above 5k",
  category: "crypto",
  volume: "100",
  settlesAt: NOW + 2 * 3_600_000,
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("MarketsOutcomes 浏览投影接线", () => {
  it("默认隐藏零成交，开关打开后回归；空分类不出分类胶囊", () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    renderGrid([CRYPTO, ECONOMICS, EMPTY]);

    expect(screen.queryByText("Zero volume market")).toBeNull();
    expect(screen.getByTestId("markets-outcome-category-crypto")).toBeTruthy();
    expect(screen.getByTestId("markets-outcome-category-economics")).toBeTruthy();
    // sports 没有市场 → 胶囊不出现（空分类隐藏）
    expect(screen.queryByTestId("markets-outcome-category-sports")).toBeNull();

    fireEvent.click(screen.getByTestId("markets-outcome-show-empty"));

    expect(screen.getByText("Zero volume market")).toBeTruthy();
  });

  it("即将到期排序按结算时间升序；无 settlesAt 排末尾", () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    renderGrid([CRYPTO, ENDING_SOON]);

    fireEvent.click(screen.getByTestId("markets-outcome-sort-endingSoon"));

    const titles = screen.getAllByRole("article").map((article) => article.textContent ?? "");
    expect(titles[0]).toContain("ETH above 5k");
    expect(titles[1]).toContain("BTC above 100k");
  });

  it("只有带 settlesAt 的卡片画结算倒计时", () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    renderGrid([CRYPTO, ENDING_SOON]);

    const countdowns = screen.getAllByTestId("outcome-card-countdown");
    expect(countdowns).toHaveLength(1);
    expect(countdowns[0]?.textContent).toContain("Ends in 2h");
  });

  it("搜索无结果时给筛选空态，不谎报没有市场", () => {
    vi.spyOn(Date, "now").mockReturnValue(NOW);
    renderGrid([CRYPTO, ECONOMICS], "nothing-matches");

    expect(screen.getByText("No outcomes match")).toBeTruthy();
  });
});
