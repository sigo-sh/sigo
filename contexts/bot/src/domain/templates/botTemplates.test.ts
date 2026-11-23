import { officialPlatformVersion } from "@sigla/skills/shell";

import { BOT_TEMPLATES, TEMPLATE_VERSION } from "./botTemplates";

describe("bot 模板常量", () => {
  it("三个模板、键唯一、版本 = 2（SIGLA-2494 相关官方 skill 条目）", () => {
    expect(BOT_TEMPLATES.map((t) => t.key)).toEqual([
      "morning_brief",
      "risk_watch",
      "trade_review",
    ]);
    expect(TEMPLATE_VERSION).toBe(2);
    for (const template of BOT_TEMPLATES) expect(template.version).toBe(2);
  });

  it("文案长度落在 DDL 的 CHECK 之内", () => {
    for (const { name, instructions, routine } of BOT_TEMPLATES) {
      expect(name.length).toBeGreaterThan(0);
      expect(name.length).toBeLessThanOrEqual(32);
      expect(instructions.length).toBeLessThanOrEqual(4000);
      expect(routine.name.length).toBeLessThanOrEqual(40);
      expect(routine.task.length).toBeLessThanOrEqual(2000);
    }
  });

  it("每个模板把相关官方 skill 加进所有者库，task 用自然语言点名（无结构化引用）", () => {
    expect(BOT_TEMPLATES.map((t) => t.officialSkills)).toEqual([
      ["morning-brief"],
      ["risk-check"],
      ["trade-review"],
    ]);
    for (const { officialSkills, routine } of BOT_TEMPLATES) {
      for (const key of officialSkills) {
        expect(officialPlatformVersion(key)).not.toBeNull();
        expect(routine.task).toContain(key);
      }
      // 方法正文已移进官方 skill：task 缩成一两句
      expect(routine.task.length).toBeLessThanOrEqual(160);
    }
  });
});
