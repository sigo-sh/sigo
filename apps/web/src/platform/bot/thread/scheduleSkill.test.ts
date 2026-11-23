import { i18n } from "@lingui/core";
import { beforeAll, describe, expect, it } from "vitest";

import { scheduleSkillSearch } from "./scheduleSkill";

// 「用 skill 建 Routine」入口（SIG-269，ADR-0370 §6）：只预填 task 文案并自然语言点名 skill，
// 不把 skill 作为结构化参数带进线程（Routine 已无 skillRefs）。
describe("scheduleSkillSearch — 只预填 task 文案", () => {
  beforeAll(() => {
    // 空 en-US catalog → msg 回退英文源
    i18n.load("en-US", {});
    i18n.activate("en-US");
  });

  it("draft 点名 skill，且不带 skill / skillVersion / skillLabel", () => {
    const search = scheduleSkillSearch(i18n, { label: "Momentum Playbook" });
    expect(search.draft).toBe("Run this on a schedule: Momentum Playbook");
    expect(search).not.toHaveProperty("skill");
    expect(search).not.toHaveProperty("skillVersion");
    expect(search).not.toHaveProperty("skillLabel");
  });

  it("带一次性预填序号，同页再次点可重挂线程", () => {
    const search = scheduleSkillSearch(i18n, { label: "A" });
    expect(typeof search.p).toBe("string");
    expect(search.p).not.toBe("");
  });
});
