import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { DetailOutcomeRow, DetailOutcomeSide, GameOddsTier } from "@sigla/prediction";

import {
  formatDelta,
  formatTicketPreviewUsd,
  outcomeRowLabel,
  outcomeSideLabel,
  ticketBalanceView,
} from "./predictionDetailViewModel";

describe("formatTicketPreviewUsd", () => {
  it("带千分位（余额可达五位数，无分隔符即显示缺陷）", () => {
    expect(formatTicketPreviewUsd(new BigNumber("18962.1149"))).toBe("$18,962.11");
  });

  it("小额照旧两位小数", () => {
    expect(formatTicketPreviewUsd(new BigNumber("2.2"))).toBe("$2.20");
  });

  it("预览走协议量化门 FLOOR：.xx9 不进位（预览宁可少不可多）", () => {
    expect(formatTicketPreviewUsd(new BigNumber("2.209"))).toBe("$2.20");
  });
});

describe("formatDelta", () => {
  it("概率差折成百分点、一位小数 HALF_UP", () => {
    expect(formatDelta(new BigNumber("-0.12345"))).toEqual({ text: "▾12.3 pts", positive: false });
    expect(formatDelta(new BigNumber("0.00125"))).toEqual({ text: "▴0.1 pts", positive: true });
  });
});

describe("ticketBalanceView", () => {
  const base = { hasAccount: true, balance: undefined, isLoading: false, isError: false };

  it("没有 active 账户 → 整行不渲（不渲 `—`：填不满的槽是承诺违约）", () => {
    expect(ticketBalanceView({ ...base, hasAccount: false, isLoading: true }).kind).toBe("hidden");
  });

  it("地址有了、余额在途 → 占位（暂态不是空槽）", () => {
    expect(ticketBalanceView({ ...base, isLoading: true }).kind).toBe("loading");
  });

  it("余额走容量门 FLOOR：$8.057 显示 $8.05，不夸大可花的钱", () => {
    expect(ticketBalanceView({ ...base, balance: new BigNumber("8.057") })).toEqual({
      kind: "value",
      text: "$8.05",
    });
  });

  it("读到余额 → 显示金额", () => {
    expect(ticketBalanceView({ ...base, balance: new BigNumber("18962.11") })).toEqual({
      kind: "value",
      text: "$18,962.11",
    });
  });

  it("零余额如实显示 $0.00（真的没钱，与读不到是两回事）", () => {
    expect(ticketBalanceView({ ...base, balance: new BigNumber(0) })).toEqual({
      kind: "value",
      text: "$0.00",
    });
  });

  it("读失败 → `—`，🔴 绝不退化成 $0.00（会让有钱的用户以为钱丢了）", () => {
    expect(ticketBalanceView({ ...base, isError: true }).kind).toBe("error");
  });

  it("有缓存值时后台重取不闪骨架", () => {
    expect(ticketBalanceView({ ...base, balance: new BigNumber("5"), isLoading: true }).kind).toBe(
      "value",
    );
  });
});

describe("outcomeRowLabel / outcomeSideLabel — 三档行名（PRD H4）", () => {
  /** 词表用可分辨的假串：断言的是「取的是词表那份」，不是英文文案本身。 */
  const TIER_LABELS: Record<GameOddsTier, string> = {
    moneyline: "ML词",
    spread: "让分词",
    total: "大小词",
  };

  const side = (label: string, line: string | null): DetailOutcomeSide => ({
    tokenId: `${label}-t`,
    label,
    price: new BigNumber("0.5"),
    line: line === null ? null : new BigNumber(line),
  });

  const row = (patch: Partial<DetailOutcomeRow>): DetailOutcomeRow => ({
    marketId: "m",
    conditionId: "0xm",
    label: "上游串",
    tier: null,
    yes: side("Yes", null),
    no: side("No", null),
    isYesNo: true,
    paletteIndex: 0,
    isResolved: false,
    ...patch,
  });

  it("MONEYLINE 行只印档名（⛔ 不印上游 groupItemTitle / 首队队名）", () => {
    const label = outcomeRowLabel(row({ tier: { tier: "moneyline", line: null } }), TIER_LABELS);
    expect(label).toBe("ML词");
    expect(label).not.toContain("上游串");
  });

  it("SPREAD 行 = 档名 + 带符号线值；TOTAL 行 = 档名 + 裸线值（总分线带正号会读成让分）", () => {
    expect(
      outcomeRowLabel(row({ tier: { tier: "spread", line: new BigNumber("-1.5") } }), TIER_LABELS),
    ).toBe("让分词 -1.5");
    expect(
      outcomeRowLabel(row({ tier: { tier: "total", line: new BigNumber("7.5") } }), TIER_LABELS),
    ).toBe("大小词 7.5");
  });

  it("tier 为 null 的行照印自带名（binary 的 Yes / multi 候选 / 足球三向的三条腿）", () => {
    expect(outcomeRowLabel(row({ label: "Draw (A vs. B)" }), TIER_LABELS)).toBe("Draw (A vs. B)");
  });

  it("侧名 = 侧名 + 该侧线值：让分次侧印 `+`，大小两侧同值不带符号", () => {
    const spread = { tier: "spread" as const, line: new BigNumber("-1.5") };
    expect(outcomeSideLabel(spread, side("Spirit", "-1.5"))).toBe("Spirit -1.5");
    expect(outcomeSideLabel(spread, side("MOUZ", "1.5"))).toBe("MOUZ +1.5");
    const total = { tier: "total" as const, line: new BigNumber("7.5") };
    expect(outcomeSideLabel(total, side("Over", "7.5"))).toBe("Over 7.5");
    expect(outcomeSideLabel(total, side("Under", "7.5"))).toBe("Under 7.5");
  });

  it("没有线值的侧（ML / 普通盘）照印侧名", () => {
    expect(outcomeSideLabel({ tier: "moneyline", line: null }, side("Spirit", null))).toBe(
      "Spirit",
    );
    expect(outcomeSideLabel(null, side("Yes", null))).toBe("Yes");
  });
});
