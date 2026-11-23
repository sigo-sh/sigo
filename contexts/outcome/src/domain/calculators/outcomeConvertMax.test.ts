import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { OutcomeQuestion } from "../entities/OutcomeQuestion";
import {
  outcomeMergeOutcomeMax,
  outcomeMergeOutcomeProceeds,
  outcomeMergeQuestionMax,
} from "./outcomeConvertMax";

describe("outcomeMergeOutcomeProceeds", () => {
  it("10 份合并到手 9.993（SIGLA-1384 testnet 实测 0.07% 费）", () => {
    expect(outcomeMergeOutcomeProceeds(new BigNumber(10)).toString()).toBe("9.993");
  });

  it("0 份到手 0", () => {
    expect(outcomeMergeOutcomeProceeds(new BigNumber(0)).toString()).toBe("0");
  });
});

describe("outcomeMergeOutcomeMax", () => {
  it("取 Yes / No 可用份额的较小者", () => {
    expect(outcomeMergeOutcomeMax(new BigNumber(10), new BigNumber(3)).toString()).toBe("3");
    expect(outcomeMergeOutcomeMax(new BigNumber(2), new BigNumber(7)).toString()).toBe("2");
  });

  it("任一侧为 0 → 0（无配对可合并）", () => {
    expect(outcomeMergeOutcomeMax(new BigNumber(0), new BigNumber(5)).toString()).toBe("0");
  });
});

function question(slotOutcomeIds: ReadonlyArray<number>): OutcomeQuestion {
  return {
    identity: { kind: "question", questionId: 42 },
    questionId: 42,
    fallbackOutcomeId: 420000,
    name: "Q",
    category: "other",
    subCategory: undefined,
    icon: undefined,
    searchKeywords: [],
    settlementDetails: { kind: "unavailable", title: "Q" },
    openInterest: undefined,
    firstYesCoin: undefined,
    slots: slotOutcomeIds.map((outcomeId) => ({
      outcomeId,
      name: `O${outcomeId}`,
      yesCoin: `#${outcomeId * 10}`,
      yesChance: undefined,
      noChance: undefined,
      volume24h: undefined,
      noVolume24h: undefined,
      quoteToken: "USDC",
    })),
  };
}

describe("outcomeMergeQuestionMax", () => {
  it("取 question 名下各 outcome 的 Yes 可用份额的最小值", () => {
    const q = question([1, 2, 3]);
    const sharesAvailable = (tokenId: number): BigNumber => {
      // yes token = outcomeId * 10
      const map: Record<number, number> = { 10: 5, 20: 2, 30: 9, 4200000: 7 };
      return new BigNumber(map[tokenId] ?? 0);
    };
    expect(outcomeMergeQuestionMax(q, sharesAvailable).toString()).toBe("2");
  });

  it("任一 outcome 的 Yes 可用份额为 0 → 整个 question 不可合并（0）", () => {
    const q = question([1, 2]);
    const sharesAvailable = (tokenId: number): BigNumber =>
      tokenId === 10 ? new BigNumber(5) : new BigNumber(0);
    expect(outcomeMergeQuestionMax(q, sharesAvailable).toString()).toBe("0");
  });

  it("fallback 腿的 Yes 参与取小：named 腿都够而 fallback 为 0 → 0（HL 会拒）", () => {
    const q = question([1, 2]);
    const sharesAvailable = (tokenId: number): BigNumber =>
      tokenId === 10 || tokenId === 20 ? new BigNumber(5) : new BigNumber(0);
    expect(outcomeMergeQuestionMax(q, sharesAvailable).toString()).toBe("0");
    const withFallback = (tokenId: number): BigNumber =>
      tokenId === 4200000 ? new BigNumber(1) : new BigNumber(5);
    expect(outcomeMergeQuestionMax(q, withFallback).toString()).toBe("1");
  });

  it("question 无任何 outcome（空 slots）→ 0", () => {
    const q = question([]);
    expect(outcomeMergeQuestionMax(q, () => new BigNumber(99)).toString()).toBe("0");
  });
});
