import { describe, expect, it } from "vitest";

import { EMPTY_APPROVAL_LEDGER } from "../approvalLedger";
import {
  compactionPreludeText,
  compactionTaintSources,
  groupSummarySegment,
  nextCompactionUsedSkills,
} from "./compactionPlan";
import { EMPTY_CONSTRAINT_LEDGER } from "./constraintLedger";

describe("前置块与污染", () => {
  it("没降级：账本 + 正文；降级格式原样（已含账本）", () => {
    const ledger = {
      entries: [{ id: 1, date: "2026-01-02", quote: "杠杆不超过 5x", revises: null }],
      nextId: 2,
    };
    const accepted = compactionPreludeText({ summary: "## 待跟进\n无", ledger, degraded: false });
    expect(accepted).toContain("「杠杆不超过 5x」");
    expect(accepted).toContain("## 待跟进\n无");
    expect(accepted).toContain("the newer one wins");
    const degraded = compactionPreludeText({
      summary: "降级正文",
      ledger: EMPTY_CONSTRAINT_LEDGER,
      degraded: true,
    });
    expect(degraded.endsWith("降级正文")).toBe(true);
  });

  it("本线程用过的 skill（ADR-0307 §4.3）：有才加一行（没有时与改前逐字相同），降级格式同样带", () => {
    const base = { summary: "## 待跟进\n无", ledger: EMPTY_CONSTRAINT_LEDGER, degraded: false };
    expect(compactionPreludeText({ ...base, usedSkills: [] })).toBe(compactionPreludeText(base));
    const withSkills = compactionPreludeText({
      ...base,
      usedSkills: ["risk-check", "morning-brief"],
    });
    expect(
      withSkills.endsWith(
        "\n\nSkills used in this thread (their instructions are not kept here; call read_skill again before following one): risk-check, morning-brief",
      ),
    ).toBe(true);
    expect(
      compactionPreludeText({ ...base, degraded: true, usedSkills: ["risk-check"] }),
    ).toContain("): risk-check");
  });

  it("用过的 skill：本次现读的在前接上一版，去重，至多 5 个", () => {
    expect(nextCompactionUsedSkills(["c", "a"], ["a", "b", "d", "e", "f"])).toEqual([
      "c",
      "a",
      "b",
      "d",
      "e",
    ]);
    expect(nextCompactionUsedSkills([], [])).toEqual([]);
  });

  it("污染来源：记录的来源；正文或审批台账含 untrusted 包装 → 兜底项", () => {
    const wrapped = '<<<untrusted_content id="x">>> hi <<<end_untrusted_content id="x">>>';
    const web = { kind: "web" as const, ref: "coindesk.com" };
    const unattributed = [{ kind: "unattributed", ref: "" }];
    const clean = { summary: "ok", taintSources: [], approvalLedger: EMPTY_APPROVAL_LEDGER };
    expect(compactionTaintSources(clean)).toEqual([]);
    expect(compactionTaintSources({ ...clean, taintSources: [web] })).toEqual([web]);
    expect(compactionTaintSources({ ...clean, summary: wrapped })).toEqual(unattributed);
    expect(compactionTaintSources({ ...clean, taintSources: [web], summary: wrapped })).toEqual([
      web,
    ]);
    expect(
      compactionTaintSources({
        ...clean,
        approvalLedger: {
          receipts: [],
          pending: [
            {
              approvalId: "a",
              kind: "persistent_change",
              action: "propose_routine",
              intent: { task: wrapped },
              deadline: "2026-11-02T00:00:00.000Z",
            },
          ],
        },
      }),
    ).toEqual(unattributed);
  });
});

describe("groupSummarySegment", () => {
  const message = (id: string, role: "user" | "assistant") => ({
    id,
    role,
    parts: [{ type: "text", text: id }],
  });

  it("按 Run 首条消息分组；认不出 Run 的前导行自成一组并按污染算", () => {
    const groups = groupSummarySegment(
      [
        message("x0", "user"),
        message("x1", "assistant"),
        message("u1", "user"),
        message("a1", "assistant"),
      ],
      [
        {
          runId: "r1",
          source: "user",
          startedAt: "2026-01-02T00:00:00.000Z",
          tainted: false,
          firstMessageId: "u1",
        },
      ],
      "2026-01-01T00:00:00.000Z",
    );
    expect(groups.map((g) => [g.runId, g.tainted, g.messages.map((m) => m.id)])).toEqual([
      ["unknown-x0", true, ["x0", "x1"]],
      ["r1", false, ["u1", "a1"]],
    ]);
  });
});
