import { describe, expect, it } from "vitest";

import type { SkillDraft } from "../skillRules";
import {
  applySkillBodyEdits,
  SKILL_AUTO_WRITES_PER_DAY,
  skillBotWriteDraft,
  skillFieldChanges,
  skillWriteCardRejection,
  skillWriteDecision,
} from "./skillBotWrite";
import { decodeSkillWriteOutcome } from "./skillWriteProtocol";

const CURRENT: SkillDraft = {
  name: "funding-review",
  title: "Funding review",
  description: "Review funding every week.",
  body: "1. List positions.\n2. Check funding.\n3. Summarize.",
  references: [{ path: "references/a.md", content: "A" }],
  requiredConnections: [],
};

describe("applySkillBodyEdits（ADR-0307 §8：oldText 唯一匹配）", () => {
  it("依次替换，前一处换完再找下一处", () => {
    expect(
      applySkillBodyEdits("a b c", [
        { oldText: "b", newText: "x" },
        { oldText: "x c", newText: "y" },
      ]),
    ).toEqual({ ok: true, body: "a y" });
  });

  it("出现多次 → edit_not_unique；找不到（含空串）→ edit_not_found，带第几处", () => {
    expect(applySkillBodyEdits("a a", [{ oldText: "a", newText: "b" }])).toEqual({
      error: "edit_not_unique",
      edit: 0,
    });
    expect(
      applySkillBodyEdits("a b", [
        { oldText: "a", newText: "c" },
        { oldText: "zz", newText: "d" },
      ]),
    ).toEqual({ error: "edit_not_found", edit: 1 });
    expect(applySkillBodyEdits("a", [{ oldText: "", newText: "b" }])).toEqual({
      error: "edit_not_found",
      edit: 0,
    });
  });
});

describe("skillBotWriteDraft", () => {
  it("新建：name / description / body 必填，不收 edits", () => {
    expect(skillBotWriteDraft(null, { name: "x", description: "d" })).toMatchObject({
      error: "invalid_input",
    });
    expect(
      skillBotWriteDraft(null, {
        name: "x",
        description: "d",
        body: "b",
        edits: [{ oldText: "a", newText: "b" }],
      }),
    ).toMatchObject({ error: "invalid_input" });
    expect(skillBotWriteDraft(null, { name: "x", description: "d", body: "b" })).toEqual({
      ok: true,
      draft: {
        name: "x",
        title: "",
        description: "d",
        body: "b",
        references: [],
        requiredConnections: [],
      },
    });
  });

  it("修改：整篇 body 拒；正文走 edits；参考文件逐个整份替换；其余沿用当前版本", () => {
    expect(skillBotWriteDraft(CURRENT, { body: "new" })).toMatchObject({
      error: "invalid_input",
    });
    expect(skillBotWriteDraft(CURRENT, {})).toMatchObject({ error: "invalid_input" });
    const result = skillBotWriteDraft(CURRENT, {
      description: "Weekly funding check.",
      edits: [{ oldText: "3. Summarize.", newText: "3. Summarize in a table." }],
      references: [{ path: "references/b.md", content: "B" }],
    });
    expect(result).toEqual({
      ok: true,
      draft: {
        ...CURRENT,
        description: "Weekly funding check.",
        body: "1. List positions.\n2. Check funding.\n3. Summarize in a table.",
        references: [
          { path: "references/a.md", content: "A" },
          { path: "references/b.md", content: "B" },
        ],
      },
    });
  });
});

describe("skillWriteDecision（§8 表，判定在 harness）", () => {
  const chat = { source: "user", customContext: false } as const;

  it("未污染聊天 Run + 所有者要求 + 24 h 未满 ⇒ 当场写", () => {
    expect(
      skillWriteDecision({
        run: chat,
        tainted: false,
        origin: "user_requested",
        autoWritesInWindow: 0,
      }),
    ).toEqual({ mode: "auto" });
  });

  it("bot 提议 / 污染 / 端点 / 24 h 满 / 找不到 Run ⇒ 确认卡并写明理由", () => {
    expect(
      skillWriteDecision({
        run: chat,
        tainted: false,
        origin: "bot_suggested",
        autoWritesInWindow: 0,
      }),
    ).toEqual({ mode: "approval", reasonCodes: ["persistent_change", "model_inferred"] });
    expect(
      skillWriteDecision({
        run: chat,
        tainted: true,
        origin: "user_requested",
        autoWritesInWindow: 0,
      }),
    ).toEqual({ mode: "approval", reasonCodes: ["persistent_change", "tainted_context"] });
    expect(
      skillWriteDecision({
        run: chat,
        tainted: false,
        origin: "user_requested",
        autoWritesInWindow: SKILL_AUTO_WRITES_PER_DAY,
      }),
    ).toEqual({
      mode: "approval",
      reasonCodes: ["persistent_change", "skill_auto_write_daily_cap"],
    });
    expect(
      skillWriteDecision({
        run: { source: "user", customContext: true },
        tainted: false,
        origin: "user_requested",
        autoWritesInWindow: 0,
      }),
    ).toMatchObject({ mode: "approval" });
    expect(
      skillWriteDecision({
        run: null,
        tainted: false,
        origin: "user_requested",
        autoWritesInWindow: 0,
      }),
    ).toMatchObject({ mode: "approval" });
  });
});

describe("skillWriteCardRejection（§8：同 Run 同名被拒不再出卡、每 Run 至多一次 bot 提议）", () => {
  const card = (status: string, origin: "user_requested" | "bot_suggested", name: string) => ({
    status,
    origin,
    name,
  });

  it("本 Run 还没出过卡 → 放行", () => {
    expect(skillWriteCardRejection({ origin: "bot_suggested", name: "a" }, [])).toBeNull();
  });

  it("同名的卡被拒过 → skill_write_declined（不分谁提的）", () => {
    const prior = [card("denied", "user_requested", "funding-review")];
    expect(
      skillWriteCardRejection({ origin: "user_requested", name: "funding-review" }, prior),
    ).toBe("skill_write_declined");
  });

  it("bot 已提议过一次（出过卡，不论批没批）→ 第二次 bot 提议 skill_suggestion_limit；所有者要求的不受限", () => {
    for (const status of ["pending", "executed", "denied"]) {
      const prior = [card(status, "bot_suggested", "first")];
      expect(skillWriteCardRejection({ origin: "bot_suggested", name: "second" }, prior)).toBe(
        "skill_suggestion_limit",
      );
      expect(
        skillWriteCardRejection({ origin: "user_requested", name: "second" }, prior),
      ).toBeNull();
    }
  });

  it("本 Run 只出过所有者要求的卡 → bot 仍可提议一次", () => {
    const prior = [card("pending", "user_requested", "first")];
    expect(skillWriteCardRejection({ origin: "bot_suggested", name: "second" }, prior)).toBeNull();
  });
});

describe("skillFieldChanges（回执的字段 diff 摘要）", () => {
  it("只列变了的字段，正文带增删行数", () => {
    expect(
      skillFieldChanges(
        { ...CURRENT, title: CURRENT.title },
        {
          ...CURRENT,
          name: "funding-weekly",
          body: "1. List positions.\n2. Check funding rates.\n3. Summarize.\n4. Post.",
        },
      ),
    ).toEqual([
      { field: "name", path: null, added: 0, removed: 0 },
      { field: "body", path: null, added: 2, removed: 1 },
    ]);
  });
});

describe("decodeSkillWriteOutcome", () => {
  it("写成了 / 没写成两种形状；坏形状 → null", () => {
    const change = {
      kind: "updated",
      skillId: "s1",
      name: "x",
      title: null,
      version: 2,
      parentVersion: 1,
      changeNote: "n",
      fields: [{ field: "body", path: null, added: 1, removed: 0 }],
    };
    expect(decodeSkillWriteOutcome({ ok: true, change, undoneAt: null, message: "m" })).toEqual({
      ok: true,
      change,
      undoneAt: null,
      message: "m",
    });
    expect(
      decodeSkillWriteOutcome({ ok: false, error: "name_taken", message: "m", skillId: "s9" }),
    ).toEqual({ ok: false, error: "name_taken", message: "m", skillId: "s9" });
    expect(decodeSkillWriteOutcome({ ok: false, error: "nope", message: "m" })).toBeNull();
    expect(
      decodeSkillWriteOutcome({ ok: true, change: { ...change, fields: [{}] }, message: "m" }),
    ).toBeNull();
  });
});
