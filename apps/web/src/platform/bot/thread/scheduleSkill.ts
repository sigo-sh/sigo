// 「先做一次 → 存成 skill → 再自动化」的入口（ADR-0307 §9.5，SIGLA-2492；ADR-0370 §6 改口径）：skill 详情
// 「Create a Routine with it」与自写回执「Run it on a schedule」都打开该 bot 的线程，只预填 task 文案并自然语言点名
// 这份 skill——Routine 不再结构化引用 skill，所有者补时间后发送即可。
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

export function scheduleSkillSearch(i18n: I18n, skill: { readonly label: string }) {
  return {
    draft: `${i18n._(msg({ message: "Run this on a schedule: " }))}${skill.label}`,
    // 一次性预填序号：同页再次点也重挂线程、重新预填
    p: Date.now().toString(36),
  };
}
