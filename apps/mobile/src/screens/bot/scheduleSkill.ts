// 「先做一次 → 存成 skill → 再自动化」的入口（ADR-0307 §9.5，SIGLA-2496；ADR-0370 §6 改口径；同 web `scheduleSkill`）：
// 自写回执「Run it on a schedule」与 skill 详情打开该 bot 的线程，只预填 task 文案并自然语言点名这份 skill——
// Routine 不再结构化引用 skill，所有者补时间后发送即可。
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

export function scheduleSkillParams(i18n: I18n, skill: { readonly label: string }) {
  return {
    draft: `${i18n._(msg({ message: "Run this on a schedule: " }))}${skill.label}`,
    // 一次性预填序号：同屏再次进入也重新预填
    p: Date.now().toString(36),
  };
}
