import type { UIMessage } from "ai";
import { describe, expect, it } from "vitest";

import type { SkillSummary } from "../../../domain/skills/skillProtocol";
import { approvalIndexOf } from "./__fixtures__/approvalThread";
import { skillWriteNotesOf } from "./skillWriteNoteModel";

function message(parts: unknown[], metadata?: unknown, id = "m-1"): UIMessage {
  return {
    id,
    role: "assistant",
    parts,
    ...(metadata === undefined ? {} : { metadata }),
  } as UIMessage;
}

const CHANGE = {
  kind: "updated",
  skillId: "s1",
  name: "funding-review",
  title: null,
  version: 2,
  parentVersion: 1,
  changeNote: "Clarified step one.",
  fields: [{ field: "body", path: null, added: 1, removed: 1 }],
};

const written = { ok: true, change: CHANGE, undoneAt: null, message: "done" };

function call(approvalId: string, output: Record<string, unknown>, tool = "save_skill") {
  return {
    type: `tool-${tool}`,
    toolCallId: `call-${approvalId}`,
    state: "output-available",
    input: {},
    output: { approvalId, ...output },
  };
}

function summary(skillId: string, currentVersion: number): SkillSummary {
  return { skillId, currentVersion } as SkillSummary;
}

describe("skillWriteNotesOf（SIGLA-2489）", () => {
  it("当场写成：还是当前版本 → live；之后被改过 → changed；库没拉到 / 缓存落后（找不到、版本更低）→ live", () => {
    const m = message([call("a1", { status: "saved", result: written, message: "m" })]);
    const thread = approvalIndexOf([m]);
    expect(skillWriteNotesOf(m, thread, [summary("s1", 2)])).toEqual([
      { approvalId: "a1", toolCallId: "call-a1", change: CHANGE, state: "live" },
    ]);
    expect(skillWriteNotesOf(m, thread, [summary("s1", 3)])[0]?.state).toBe("changed");
    // 刚写完、列表还没重拉：找不到这份 skill / 版本更低都不是「已被改过」（实测误判过）
    expect(skillWriteNotesOf(m, thread, [])[0]?.state).toBe("live");
    expect(skillWriteNotesOf(m, thread, [summary("s1", 1)])[0]?.state).toBe("live");
    expect(skillWriteNotesOf(m, thread, undefined)[0]?.state).toBe("live");
  });

  it("撤销后：回执里的结果带 undoneAt → undone（优先于库现状）", () => {
    const m = message([call("a1", { status: "saved", result: written, message: "m" })]);
    const receipt = {
      approvalId: "a1",
      kind: "persistent_change",
      action: "save_skill",
      intent: {},
      status: "executed",
      result: { ...written, undoneAt: "2026-11-16T00:00:00.000Z" },
      resolvedAt: "2026-11-16T00:00:00.000Z",
    };
    const later = message([], { approvalReceipts: [receipt] }, "m-2");
    expect(skillWriteNotesOf(m, approvalIndexOf([m, later]), [summary("s1", 3)])[0]).toMatchObject({
      state: "undone",
    });
  });

  it("没写成 / 进确认卡 / 判定前拒 / 别的 tool → 不出行", () => {
    const m = message([
      call("a1", { status: "not_saved", result: { ok: false, error: "skill_changed" } }),
      call("a2", { status: "awaiting_approval", message: "m" }),
      call("a3", { status: "rejected", error: "not_loaded", message: "m", skillId: "s1" }),
      call("a4", { status: "saved", result: written, message: "m" }, "save_profile_entry"),
    ]);
    expect(skillWriteNotesOf(m, approvalIndexOf([m]), [])).toEqual([]);
  });
});
