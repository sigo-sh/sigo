import { describe, expect, it } from "vitest";

import { OFFICIAL_SKILLS } from "@sigla/skills/shell";

import { OFFICIAL_SKILL_COPY } from "./officialSkillCopy";

describe("官方 skill 文案 msgid 与官方目录常量逐字一致（source-text-as-id）", () => {
  it("每份官方 skill 都有文案，且不多不少", () => {
    expect(Object.keys(OFFICIAL_SKILL_COPY).sort()).toEqual(
      OFFICIAL_SKILLS.map((skill) => skill.key).sort(),
    );
  });

  it.each(OFFICIAL_SKILLS.map((skill) => [skill.key, skill] as const))("%s", (key, skill) => {
    expect(OFFICIAL_SKILL_COPY[key]?.title.message).toBe(skill.title);
    expect(OFFICIAL_SKILL_COPY[key]?.summary.message).toBe(skill.summary);
  });
});
