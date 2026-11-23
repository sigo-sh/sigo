import { describe, expect, it } from "vitest";

import { estimateSkillTokens, SKILL_READ_MAX_TOKENS } from "../skills/skillRules";
import { clearedReadSkillOutput, fitReadSkillContent, ReadSkillInputSchema } from "./readSkillTool";

describe("read_skill 入参与结果（ADR-0307 §4.2 / §4.3）", () => {
  it("三选一：name / name + path / query；其余组合拒", () => {
    for (const ok of [
      { name: "risk-check" },
      { name: "risk-check", path: "references/a.md" },
      { query: "funding" },
    ]) {
      expect(ReadSkillInputSchema.safeParse(ok).success).toBe(true);
    }
    for (const bad of [
      {},
      { path: "references/a.md" },
      { name: "a", query: "b" },
      { query: "b", path: "references/a.md" },
      { name: "a", extra: 1 },
    ]) {
      expect(ReadSkillInputSchema.safeParse(bad).success).toBe(false);
    }
  });

  it("单次结果 ≤ 8K token：没超原样；超了截到预算内", () => {
    expect(fitReadSkillContent("short")).toEqual({ content: "short", truncated: false });
    const fitted = fitReadSkillContent("字".repeat(20_000));
    expect(fitted.truncated).toBe(true);
    expect(estimateSkillTokens(fitted.content)).toBeLessThanOrEqual(SKILL_READ_MAX_TOKENS);
    expect(estimateSkillTokens(fitted.content)).toBeGreaterThan(SKILL_READ_MAX_TOKENS - 400);
  });

  it("清理占位：读到内容的结果换成固定句（带 name 与版本）；错误与 query 结果不动", () => {
    expect(
      clearedReadSkillOutput({ skillId: "s1", name: "risk-check", version: 3, body: "…" }),
    ).toBe('[Skill "risk-check" (version 3) was read here. Call read_skill again to use it.]');
    expect(
      clearedReadSkillOutput({
        name: "risk-check",
        version: 1,
        path: "references/a.md",
        content: "…",
      }),
    ).toBe('[Skill "risk-check" (version 1) was read here. Call read_skill again to use it.]');
    const error = { error: "skill_not_found", message: "…" };
    expect(clearedReadSkillOutput(error)).toBe(error);
    const query = { skills: [{ name: "a", description: "b" }] };
    expect(clearedReadSkillOutput(query)).toBe(query);
  });
});
