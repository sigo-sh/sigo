import { describe, expect, it } from "vitest";

import { estimateTokens } from "@sigla/agent-tooling";

import { DEGRADED_DEBT_TOKEN_BUDGET, degradedSummary } from "./degradedSummary";

const LEDGER = {
  nextId: 2,
  entries: [{ id: 1, date: "2026-01-05", quote: "以后杠杆不超过 5x", revises: null }],
};
const PREV = "## 待跟进\n- [2026-01-07] FOMC 前提醒减仓\n\n## 决定与审批\n无\n\n## 交易记录\n无";

describe("degradedSummary", () => {
  it("账本 + 上一版摘要 + 未摘要的用户原话段（按时间顺序）", () => {
    const out = degradedSummary({
      ledger: LEDGER,
      previousBody: PREV,
      userMessages: [
        { date: "2026-01-10", text: "周末不开新仓" },
        { date: "2026-01-11", text: "BTC 资金费率转负提醒我" },
      ],
    });
    expect(out.text).toBe(
      [
        "## 用户约束",
        "- [C1 · 2026-01-05] 「以后杠杆不超过 5x」",
        "",
        PREV,
        "",
        "## 未摘要的用户原话（压缩欠账，下次补上）",
        "- [2026-01-10] 周末不开新仓",
        "- [2026-01-11] BTC 资金费率转负提醒我",
      ].join("\n"),
    );
    expect(out).toMatchObject({ kept: 2, dropped: 0 });
  });

  it("没有上一版摘要：三段写「无」", () => {
    const out = degradedSummary({
      ledger: { entries: [], nextId: 1 },
      previousBody: null,
      userMessages: [],
    });
    expect(out.text).toBe(
      "## 用户约束\n无\n\n## 待跟进\n无\n\n## 决定与审批\n无\n\n## 交易记录\n无\n\n## 未摘要的用户原话（压缩欠账，下次补上）\n无",
    );
  });

  it("超 2K token：保留最新的，标注省略条数", () => {
    const messages = Array.from({ length: 40 }, (_, i) => ({
      date: `2026-02-${String((i % 28) + 1).padStart(2, "0")}`,
      text: `第${String(i)}条：${"规矩".repeat(50)}`,
    }));
    const out = degradedSummary({ ledger: LEDGER, previousBody: PREV, userMessages: messages });
    const debt = out.text.split("## 未摘要的用户原话（压缩欠账，下次补上）\n")[1]!;
    expect(estimateTokens(debt)).toBeLessThanOrEqual(DEGRADED_DEBT_TOKEN_BUDGET);
    expect(out.dropped).toBeGreaterThan(0);
    expect(out.kept + out.dropped).toBe(40);
    expect(debt.startsWith(`（更早 ${String(out.dropped)} 条省略，可回读）\n`)).toBe(true);
    expect(debt.trimEnd().endsWith(messages[39]!.text)).toBe(true);
    expect(debt).not.toContain("第0条");
  });

  it("最新一条本身就超预算：截断它而不是一条不留", () => {
    const huge = "长".repeat(5_000);
    const out = degradedSummary({
      ledger: LEDGER,
      previousBody: PREV,
      userMessages: [{ date: "2026-03-01", text: huge }],
    });
    const debt = out.text.split("## 未摘要的用户原话（压缩欠账，下次补上）\n")[1]!;
    expect(out.kept).toBe(1);
    expect(debt.startsWith("- [2026-03-01] 长")).toBe(true);
    expect(debt.endsWith("…")).toBe(true);
    expect(estimateTokens(debt)).toBeLessThanOrEqual(DEGRADED_DEBT_TOKEN_BUDGET);
  });
});
