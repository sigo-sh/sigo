import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { OutcomeQuestion, StandaloneOutcome } from "../../domain/entities/OutcomeQuestion";
import {
  findOutcomeNavigationTarget,
  outcomeNavigationTargets,
  outcomeSideNavigationTargets,
  resolveOutcomeLocator,
} from "./outcomeNavigation";

const question: OutcomeQuestion = {
  identity: { kind: "question", questionId: 1270 },
  questionId: 1270,
  fallbackOutcomeId: 999999,
  name: "2026 World Series Winner",
  category: "sports",
  subCategory: undefined,
  icon: undefined,
  settlementDetails: { kind: "unavailable", title: "2026 World Series Winner" },
  searchKeywords: [],
  openInterest: new BigNumber(0),
  firstYesCoin: "#170100",
  slots: [
    {
      outcomeId: 17010,
      name: "Los Angeles Dodgers",
      yesCoin: "#170100",
      yesChance: new BigNumber("0.315"),
      noChance: new BigNumber("0.8"),
      volume24h: new BigNumber(0),
      noVolume24h: new BigNumber(0),
      quoteToken: "USDC",
      sides: [
        { binarySide: 0, side: "yes", token: 170100, label: "Yes" },
        { binarySide: 1, side: "no", token: 170101, label: "No" },
      ],
      sideSlugs: ["world-series-dodgers-yes", "world-series-dodgers-no"],
    },
  ],
};

describe("outcomeNavigationTargets", () => {
  it("单结果 question 浏览目标只出结果的 Yes 侧", () => {
    expect(outcomeNavigationTargets(question).map(({ coin, slug }) => ({ coin, slug }))).toEqual([
      { coin: "#170100", slug: "world-series-dodgers-yes" },
    ]);
  });

  it("standalone 同为单 slot 仍保留两侧浏览目标", () => {
    const { questionId: _questionId, ...base } = question;
    const standalone: StandaloneOutcome = {
      ...base,
      identity: { kind: "standalone", outcomeId: 17010 },
      outcomeId: 17010,
    };

    expect(outcomeNavigationTargets(standalone).map(({ coin, slug }) => ({ coin, slug }))).toEqual([
      { coin: "#170100", slug: "world-series-dodgers-yes" },
      { coin: "#170101", slug: "world-series-dodgers-no" },
    ]);
  });

  it("outcomeSideNavigationTargets 对 question 也暴露 No 侧，供交易面切侧", () => {
    expect(
      outcomeSideNavigationTargets(question).map(({ coin, slug }) => ({ coin, slug })),
    ).toEqual([
      { coin: "#170100", slug: "world-series-dodgers-yes" },
      { coin: "#170101", slug: "world-series-dodgers-no" },
    ]);
  });

  it("单结果 question 的 No 深链仍解析到 No 侧", () => {
    expect(findOutcomeNavigationTarget([question], "world-series-dodgers-no")).toMatchObject({
      coin: "#170101",
      side: { binarySide: 1 },
      chance: new BigNumber("0.8"),
    });
  });
});

describe("resolveOutcomeLocator —— outcome 定位串规范化（ADR-0180）", () => {
  it.each([
    ["规范 slug", "world-series-dodgers-no", "#170101", true],
    ["大小写变体", "World-Series-Dodgers-No", "#170101", false],
    ["raw outcome coin", "#170100", "#170100", false],
  ] as const)("%s：%j → %s", (_case, raw, coin, isCanonical) => {
    const resolved = resolveOutcomeLocator(raw, [question]);
    expect(resolved?.target.coin).toBe(coin);
    expect(resolved?.locator).toBe(resolved?.target.slug);
    expect(resolved?.isCanonical).toBe(isCanonical);
  });

  it.each(["world-series-cubs-yes", "#999990", ""])("查不到 → null：%j", (raw) => {
    expect(resolveOutcomeLocator(raw, [question])).toBeNull();
  });
});
