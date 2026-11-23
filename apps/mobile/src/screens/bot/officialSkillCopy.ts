// 官方 skill 的界面标题与一句话说明（SIGLA-2494，ADR-0307 §10；文案由大佬拍板，见 SIGLA-2463 §0）：`@sigla/bot` 的 `OFFICIAL_SKILLS` 是 en-US
// 源文兼 msgid，这里用同一字面量走 lingui 宏抽进 catalog（服务端没有 catalog）。字面量与常量逐字一致由单测钉住。模型只见英文 name / 正文。
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

// 官方标题与模板名同字面量（Morning Brief / Trade Review）但译法不同（早报 vs 早报员）：标题一律带 context `official-skill-title` 分开 msgid。

export interface OfficialSkillCopy {
  readonly title: MessageDescriptor;
  readonly summary: MessageDescriptor;
}

export const OFFICIAL_SKILL_COPY: Readonly<Record<string, OfficialSkillCopy>> = {
  "morning-brief": {
    title: msg({ message: "Morning Brief", context: "official-skill-title" }),
    summary: msg`Prices, funding, OI, liquidation distance and news in one brief.`,
  },
  "risk-check": {
    title: msg({ message: "Risk Check", context: "official-skill-title" }),
    summary: msg`Read liquidation distance, margin and funding in a fixed order.`,
  },
  "trade-review": {
    title: msg({ message: "Trade Review", context: "official-skill-title" }),
    summary: msg`Review fills, realized PnL, fees and funding over a period.`,
  },
  "trade-journal": {
    title: msg({ message: "Trade Journal", context: "official-skill-title" }),
    summary: msg`Record each trade's thesis, plan, result and lesson.`,
  },
};

/** 官方 key → 文案；本端不认识的 key（平台新上架、壳未更新）→ null，界面退回 key。 */
export function officialSkillCopyOf(key: string): OfficialSkillCopy | null {
  return OFFICIAL_SKILL_COPY[key] ?? null;
}
