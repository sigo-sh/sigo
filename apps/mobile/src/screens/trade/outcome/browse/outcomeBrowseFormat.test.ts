import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { OutcomeBrowseProjection, OutcomeCard, OutcomeProbabilityPoint } from "@sigla/outcome";

import {
  buildOutcomeStepPath,
  outcomeBrowseListRows,
  outcomeChanceText,
  outcomeCountdownText,
  outcomeRemainingMs,
  outcomeSettlesInText,
  outcomeSortArrow,
  outcomeVolumeText,
} from "./outcomeBrowseFormat";

function card(identityKey: string): OutcomeCard {
  return { identityKey } as OutcomeCard;
}

describe("outcomeCountdownText", () => {
  it("按稿的紧凑档：分 / 时+分 / 时 / 天+时 / 天", () => {
    const minute = 60_000;
    expect(outcomeCountdownText(42 * minute)).toBe("42m");
    expect(outcomeCountdownText(72 * minute)).toBe("1h 12m");
    expect(outcomeCountdownText(3 * 60 * minute)).toBe("3h");
    expect(outcomeCountdownText(28 * 60 * minute)).toBe("1d 4h");
    expect(outcomeCountdownText(3 * 24 * 60 * minute)).toBe("3d");
  });

  it("不足一分钟按 1m；已到期 / 非有限值不给倒计时", () => {
    expect(outcomeCountdownText(1_000)).toBe("1m");
    expect(outcomeCountdownText(0)).toBeUndefined();
    expect(outcomeCountdownText(-5)).toBeUndefined();
    expect(outcomeCountdownText(Number.NaN)).toBeUndefined();
  });
});

describe("outcomeRemainingMs / outcomeSettlesInText", () => {
  it("无 settlesAt → null（不画倒计时）", () => {
    expect(outcomeRemainingMs(undefined, 1_000)).toBeNull();
    expect(outcomeSettlesInText(undefined, 1_000)).toBeUndefined();
  });

  it("已到期按 0 计，倒计时串为 undefined", () => {
    expect(outcomeRemainingMs(500, 1_000)).toBe(0);
    expect(outcomeSettlesInText(500, 1_000)).toBeUndefined();
  });
});

describe("outcomeChanceText / outcomeVolumeText", () => {
  it("概率缺失印占位，0 是真实值", () => {
    expect(outcomeChanceText(undefined)).toBe("—");
    expect(outcomeChanceText(new BigNumber(0))).toBe("0%");
    expect(outcomeChanceText(new BigNumber("0.63"))).toBe("63%");
  });

  it("成交量缺失印占位，有值走紧凑 USD", () => {
    expect(outcomeVolumeText(undefined)).toBe("—");
    expect(outcomeVolumeText(new BigNumber("13100"))).toBe("$13.1K");
  });
});

describe("buildOutcomeStepPath", () => {
  const point = (probability: string): OutcomeProbabilityPoint => ({
    t: 0,
    probability: new BigNumber(probability),
  });

  it("step-after：H 到下一列、V 到新概率", () => {
    expect(buildOutcomeStepPath([point("0.5"), point("1")], 100, 100, 0)).toBe(
      "M0.0,50.0H100.0V0.0",
    );
  });

  it("少于两点不拉假线", () => {
    expect(buildOutcomeStepPath([], 100, 100)).toBe("");
    expect(buildOutcomeStepPath([point("0.5")], 100, 100)).toBe("");
    expect(buildOutcomeStepPath([point("0.5"), point("1")], 0, 100)).toBe("");
  });

  it("概率越界按 0~1 夹取", () => {
    expect(buildOutcomeStepPath([point("0"), point("2")], 10, 10, 0)).toBe("M0.0,10.0H10.0V0.0");
  });
});

describe("outcomeBrowseListRows", () => {
  it("All 视图按段出段行（每段带截断后的卡与 hasMore）", () => {
    const projection = {
      kind: "all",
      sections: [
        { category: "crypto", cards: [card("question:1")], hasMore: true },
        { category: "economics", cards: [card("question:2")], hasMore: false },
      ],
      hero: null,
      endingSoon: [],
      visibleCategories: ["crypto", "economics"],
      venues: [],
    } as unknown as OutcomeBrowseProjection;
    expect(outcomeBrowseListRows(projection)).toEqual([
      { kind: "section", category: "crypto", cards: [card("question:1")], hasMore: true },
      { kind: "section", category: "economics", cards: [card("question:2")], hasMore: false },
    ]);
  });

  it("单分类视图拍平为卡片行", () => {
    const projection = {
      kind: "category",
      category: "crypto",
      cards: [card("question:1"), card("question:2")],
      visibleCategories: ["crypto"],
      venues: [],
    } as unknown as OutcomeBrowseProjection;
    expect(outcomeBrowseListRows(projection)).toEqual([
      { kind: "card", card: card("question:1") },
      { kind: "card", card: card("question:2") },
    ]);
  });
});

describe("outcomeSortArrow", () => {
  it("即将到期升序，其余降序（稿：24h volume ↓）", () => {
    expect(outcomeSortArrow("endingSoon")).toBe("↑");
    expect(outcomeSortArrow("volume")).toBe("↓");
    expect(outcomeSortArrow("probability")).toBe("↓");
  });
});
