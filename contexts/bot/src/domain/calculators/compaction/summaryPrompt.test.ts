import { describe, expect, it } from "vitest";

import {
  buildSummaryRequest,
  renderCompactionSummary,
  SUMMARY_BODY_SECTIONS,
  SUMMARY_SECTION_CAPS,
  SUMMARY_SYSTEM_PROMPT,
} from "./summaryPrompt";

describe("buildSummaryRequest", () => {
  it("system = 定稿 prompt；user = 当前约束 + 上一版摘要 + 新片段，空的写「（无）」", () => {
    const messages = buildSummaryRequest({
      ledger: {
        nextId: 2,
        entries: [{ id: 1, date: "2026-01-05", quote: "杠杆不超过 5x", revises: null }],
      },
      previousBody: null,
      segment: "=== 2026-01-06 08:00 · 用户对话 ===\n[用户] 你好",
    });
    expect(messages).toEqual([
      { role: "system", content: SUMMARY_SYSTEM_PROMPT },
      {
        role: "user",
        content:
          "<当前约束>\n- [C1 · 2026-01-05] 「杠杆不超过 5x」\n</当前约束>\n\n<上一版摘要>\n（无）\n</上一版摘要>\n\n<新的历史片段>\n=== 2026-01-06 08:00 · 用户对话 ===\n[用户] 你好\n</新的历史片段>",
      },
    ]);
  });
});

describe("SUMMARY_SECTION_CAPS", () => {
  it("与 prompt 里写给模型的「最多 N 条」一致（两处副本，改一处必须改另一处并重录 cassette）", () => {
    for (const section of SUMMARY_BODY_SECTIONS) {
      const block = SUMMARY_SYSTEM_PROMPT.split(`## ${section}\n`)[1]?.split("\n")[0] ?? "";
      expect(block, section).toMatch(
        new RegExp(`^最多 ${String(SUMMARY_SECTION_CAPS[section])} 条`),
      );
    }
  });
});

describe("renderCompactionSummary", () => {
  it("账本在前、标题「用户约束」；空账本写「无」", () => {
    expect(renderCompactionSummary({ nextId: 1, entries: [] }, "## 待跟进\n无")).toBe(
      "## 用户约束\n无\n\n## 待跟进\n无",
    );
  });
});
