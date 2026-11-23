// 选择器概率摘要（spec §6）：领先项 / 前 N 项 / 二元 Yes 概率的派生行为。
import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { OutcomeQuestion, OutcomeSlot, StandaloneOutcome } from "../entities/OutcomeQuestion";
import type { OutcomeSideMetadata } from "../value-objects/OutcomeSide";
import { outcomeChanceSummary, outcomeLeadingChance } from "./outcomeChanceSummary";

function sides(outcomeId: number, yesLabel: string, noLabel: string): OutcomeSideMetadata[] {
  return [
    { binarySide: 0, side: "yes", token: outcomeId * 10, label: yesLabel },
    { binarySide: 1, side: "no", token: outcomeId * 10 + 1, label: noLabel },
  ];
}

function slot(
  name: string,
  outcomeId: number,
  yesChance: string | undefined,
  slotSides: OutcomeSideMetadata[] | null = sides(outcomeId, "Yes", "No"),
  noChance?: string,
): OutcomeSlot {
  return {
    outcomeId,
    name,
    yesCoin: `#${outcomeId * 10}`,
    yesChance: yesChance === undefined ? undefined : new BigNumber(yesChance),
    noChance: noChance === undefined ? undefined : new BigNumber(noChance),
    volume24h: new BigNumber(0),
    noVolume24h: new BigNumber(0),
    quoteToken: "USDC",
    ...(slotSides === null ? {} : { sides: slotSides }),
  };
}

function market(slots: OutcomeSlot[]): OutcomeQuestion {
  return {
    identity: { kind: "question", questionId: 7 },
    questionId: 7,
    fallbackOutcomeId: 70000,
    name: "NFC West winner",
    category: "sports",
    subCategory: undefined,
    icon: undefined,
    settlementDetails: { kind: "unavailable", title: "NFC West winner" },
    searchKeywords: [],
    slots,
    openInterest: new BigNumber(0),
    firstYesCoin: slots[0]?.yesCoin,
  };
}

function standalone(marketSlot: OutcomeSlot): StandaloneOutcome {
  const { questionId: _questionId, ...base } = market([marketSlot]);
  return {
    ...base,
    identity: { kind: "standalone", outcomeId: marketSlot.outcomeId },
    outcomeId: marketSlot.outcomeId,
  };
}

function leadingOf(summary: ReturnType<typeof outcomeChanceSummary>) {
  if (summary === null) throw new Error("expected summary");
  return outcomeLeadingChance(summary);
}

function entriesOf(summary: ReturnType<typeof outcomeChanceSummary>) {
  if (summary?.kind !== "ranked") throw new Error(`expected ranked, got ${summary?.kind}`);
  return summary.top.map((entry) => [entry.label, entry.chance?.toString()]);
}

describe("outcomeChanceSummary", () => {
  it("单结果 question 的摘要保留结果名与 Yes 概率，不展开 No 侧", () => {
    const summary = outcomeChanceSummary(market([slot("Los Angeles Dodgers", 17010, "0.315")]));

    expect(entriesOf(summary)).toEqual([["Los Angeles Dodgers", "0.315"]]);
    expect(summary).toMatchObject({ remainingCount: 0 });
    expect(leadingOf(summary)?.toString()).toBe("0.315");
  });

  it("标准 Yes / No 二元市场只给 Yes 概率", () => {
    const summary = outcomeChanceSummary(standalone(slot("BTC above 64,500?", 1, "0.13")));

    expect(summary).toEqual({ kind: "yesNo", yesChance: new BigNumber("0.13") });
    expect(leadingOf(summary)?.toString()).toBe("0.13");
  });

  it("标准二元缺 Yes mark → yesChance 缺失，不杜撰", () => {
    const summary = outcomeChanceSummary(standalone(slot("BTC above 64,500?", 1, undefined)));

    expect(summary).toEqual({ kind: "yesNo", yesChance: undefined });
    expect(leadingOf(summary)).toBeUndefined();
  });

  it("具名对抗二元（单 slot 两侧非 Yes/No）→ 两侧按概率降序，No 侧取独立 mark", () => {
    const summary = outcomeChanceSummary(
      standalone(slot("ATL v MIA", 3, "0.34", sides(3, "ATL", "MIA"), "0.8")),
    );

    expect(entriesOf(summary)).toEqual([
      ["MIA", "0.8"],
      ["ATL", "0.34"],
    ]);
    expect(summary).toMatchObject({ remainingCount: 0 });
    expect(leadingOf(summary)?.toString()).toBe("0.8");
  });

  it("多选项：按 Yes 概率降序取前 N，剩余计入 +N，领先项 = 第一名", () => {
    const summary = outcomeChanceSummary(
      market([
        slot("ARI", 10, "0.22"),
        slot("SF", 11, "0.78"),
        slot("SEA", 12, "0.05"),
        slot("LAR", 13, "0.04"),
      ]),
    );

    expect(entriesOf(summary)).toEqual([
      ["SF", "0.78"],
      ["ARI", "0.22"],
    ]);
    expect(summary).toMatchObject({ remainingCount: 2 });
    expect(leadingOf(summary)?.toString()).toBe("0.78");
  });

  it("恰好 2 个选项：不追加 +N，领先项在前（不守 wire 原序）", () => {
    const summary = outcomeChanceSummary(
      market([slot("Democrats", 20, "0.47"), slot("Republicans", 21, "0.53")]),
    );

    expect(entriesOf(summary)).toEqual([
      ["Republicans", "0.53"],
      ["Democrats", "0.47"],
    ]);
    expect(summary).toMatchObject({ remainingCount: 0 });
  });

  it("缺概率的选项沉底；同概率保持 wire 原序", () => {
    const summary = outcomeChanceSummary(
      market([
        slot("A", 30, undefined),
        slot("B", 31, "0.3"),
        slot("C", 32, "0.3"),
        slot("D", 33, "0.1"),
      ]),
    );

    expect(entriesOf(summary)).toEqual([
      ["B", "0.3"],
      ["C", "0.3"],
    ]);
    expect(summary).toMatchObject({ remainingCount: 2 });
  });

  it("全部选项缺概率 → 仍列前 N 名称，领先概率缺失", () => {
    const summary = outcomeChanceSummary(
      market([slot("A", 40, undefined), slot("B", 41, undefined), slot("C", 42, undefined)]),
    );

    expect(entriesOf(summary)).toEqual([
      ["A", undefined],
      ["B", undefined],
    ]);
    expect(summary).toMatchObject({ remainingCount: 1 });
    expect(leadingOf(summary)).toBeUndefined();
  });

  it("单 slot 缺 side metadata → 降级为一个以 slot 名命名的选项，不猜 Yes/No", () => {
    const summary = outcomeChanceSummary(standalone(slot("Mystery", 50, "0.6", null)));

    expect(entriesOf(summary)).toEqual([["Mystery", "0.6"]]);
    expect(summary).toMatchObject({ remainingCount: 0 });
  });

  it("全部已结算（无 slot）→ null，与卡片投影一致不进列表", () => {
    expect(outcomeChanceSummary(market([]))).toBeNull();
  });
});
