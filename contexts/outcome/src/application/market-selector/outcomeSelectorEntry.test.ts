import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { createIncrementalRows } from "@sigla/market-selector";

import type { OutcomeChanceSummary } from "../../domain/calculators/outcomeChanceSummary";
import type { StandaloneOutcome } from "../../domain/entities/OutcomeQuestion";
import type { OutcomeCard } from "../browse/outcomeCard";
import {
  outcomeSelectorCacheEntries,
  toOutcomeSelectorEntry,
  type OutcomeSelectorEntry,
} from "./outcomeSelectorEntry";

function card(
  chanceSummary: OutcomeChanceSummary,
  rows: OutcomeCard["rows"] = [
    {
      label: "Yes",
      chance: new BigNumber("0.63"),
      multiplier: undefined,
      dir: "up",
      binarySide: 0,
      coin: "#420",
      slug: "outcome-42-0",
      dot: { kind: "side", binarySide: 0 },
    },
  ],
): OutcomeCard {
  return {
    identity: { kind: "question", questionId: 42 },
    identityKey: "question:42",
    title: "Who wins?",
    icon: undefined,
    categoryKey: "sports",
    isBinary: false,
    isYesNoBinary: false,
    outcomeCount: rows.length,
    selectorVolume24h: new BigNumber("321"),
    openInterest: new BigNumber("4831"),
    feedVolume24h: new BigNumber("0"),
    searchTerms: [],
    rows,
    chanceSummary,
  };
}

const RANKED: OutcomeChanceSummary = {
  kind: "ranked",
  top: [
    { label: "SF", chance: new BigNumber("0.78") },
    { label: "ARI", chance: new BigNumber("0.22") },
  ],
  remainingCount: 3,
};

describe("toOutcomeSelectorEntry", () => {
  it("正常：facets 带分类与结果名搜索词，ticker 带领先项概率，导航目标 = 主行 slug", () => {
    const entry = toOutcomeSelectorEntry({ card: card(RANKED), isFavorite: true });

    expect(entry?.facets).toMatchObject({
      kind: "outcome",
      key: "outcome:question:42",
      ticker: "Who wins?",
      searchTerms: ["Yes"],
      isFavorite: true,
      outcomeCategory: "sports",
      metrics: { volume24h: 321, priceChange24h: null, openInterest: 4831 },
    });
    expect(entry?.primarySlug).toBe("outcome-42-0");
    expect(entry?.ticker.leadingChance?.toString()).toBe("0.78");
    expect(entry?.ticker.chanceSummary).toBe(RANKED);
    expect(entry?.ticker.volume24h?.toString()).toBe("321");
    expect(entry?.ticker.openInterest?.toString()).toBe("4831");
  });

  it("无主行 ⇒ 不出行", () => {
    expect(toOutcomeSelectorEntry({ card: card(RANKED, []), isFavorite: false })).toBeNull();
  });
});

function standalone(outcomeId: number, slotCount = 1): StandaloneOutcome {
  const slots = Array.from({ length: slotCount }, () => ({
    outcomeId,
    name: "Yes",
    yesCoin: `#${String(outcomeId * 10)}`,
    yesChance: new BigNumber("0.5"),
    noChance: undefined,
    volume24h: new BigNumber("1"),
    noVolume24h: new BigNumber("1"),
    quoteToken: "USDC",
    sides: [
      { binarySide: 0 as const, side: "yes" as const, token: outcomeId * 10, label: "Yes" },
      { binarySide: 1 as const, side: "no" as const, token: outcomeId * 10 + 1, label: "No" },
    ] as const,
    sideSlugs: [`slot-${String(outcomeId)}-yes`, `slot-${String(outcomeId)}-no`] as const,
  }));
  return {
    identity: { kind: "standalone", outcomeId },
    outcomeId,
    name: `Market ${String(outcomeId)}`,
    category: "other",
    subCategory: undefined,
    icon: undefined,
    settlementDetails: { kind: "unavailable", title: "x" },
    searchKeywords: [],
    slots,
    openInterest: new BigNumber(0),
    firstYesCoin: slots[0]?.yesCoin,
  };
}

describe("outcomeSelectorCacheEntries", () => {
  it("全部 slot 已结算的市场不出行；收藏按 identityKey 判", () => {
    const entries = createIncrementalRows<OutcomeSelectorEntry>().update(
      outcomeSelectorCacheEntries({
        markets: [standalone(1), standalone(2, 0)],
        favorites: ["standalone:1"],
      }),
    );

    expect(entries.map((entry) => [entry.facets.key, entry.facets.isFavorite])).toEqual([
      ["outcome:standalone:1", true],
    ]);
  });

  it("market 身份不变 ⇒ entry 同一引用；收藏集合换新 ⇒ 重投影", () => {
    const cache = createIncrementalRows<OutcomeSelectorEntry>();
    const markets = [standalone(1)];
    const favorites: ReadonlyArray<string> = [];
    const [first] = cache.update(outcomeSelectorCacheEntries({ markets, favorites }));
    const [second] = cache.update(outcomeSelectorCacheEntries({ markets, favorites }));
    const [third] = cache.update(
      outcomeSelectorCacheEntries({ markets, favorites: ["standalone:1"] }),
    );

    expect(second).toBe(first);
    expect(third).not.toBe(first);
    expect(third?.facets.isFavorite).toBe(true);
  });
});
