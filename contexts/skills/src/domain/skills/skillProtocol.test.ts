import { describe, expect, it } from "vitest";

import { skillsAvailableToBot, skillVisibleToBot, type SkillScope } from "./skillProtocol";

describe("可见范围派生（ADR-0307 §1 / §11）", () => {
  const all: SkillScope = { mode: "all_bots" };
  const onlyA: SkillScope = { mode: "bots", botIds: ["a"] };
  const none: SkillScope = { mode: "bots", botIds: [] };

  it("全部 bot 对谁都可见；指定集合只对集合里的 bot 可见；空集合对谁都不可见", () => {
    expect(skillVisibleToBot({ scope: all }, "a")).toBe(true);
    expect(skillVisibleToBot({ scope: onlyA }, "a")).toBe(true);
    expect(skillVisibleToBot({ scope: onlyA }, "b")).toBe(false);
    expect(skillVisibleToBot({ scope: none }, "a")).toBe(false);
  });

  it("Skills · N available：只数启用且在范围里的", () => {
    const skills = [
      { enabled: true, scope: all },
      { enabled: true, scope: onlyA },
      { enabled: false, scope: all },
      { enabled: true, scope: none },
    ];
    expect(skillsAvailableToBot(skills, "a")).toBe(2);
    expect(skillsAvailableToBot(skills, "b")).toBe(1);
  });
});
