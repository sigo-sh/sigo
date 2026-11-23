// 模板卡与实例化文案（SIGLA-1660，web 照 mobile `templateCopy.ts` 复制；web 不复用 mobile 文案文件）：模板常量（`@sigla/bot` 的 BOT_TEMPLATES）是 en-US 源文兼 msgid；这里用同一字面量
// 走 lingui 宏，抽进 catalog 才能按 App locale 翻译后再实例化（服务端没有 catalog）。字面量与常量逐字一致由单测钉住。
// `summary` 只用于模板卡（不进库）。风控巡检（条件 Routine）随 SIGLA-1661 上架。
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { TemplateKey } from "@sigla/bot";

export interface TemplateCopy {
  readonly name: MessageDescriptor;
  readonly summary: MessageDescriptor;
  /** 稿 `web-bot-empty` 模板卡：触发节奏一行 + 一句话简介（不进库）。 */
  readonly when: MessageDescriptor;
  readonly blurb: MessageDescriptor;
  readonly instructions: MessageDescriptor;
  readonly routineName: MessageDescriptor;
  readonly task: MessageDescriptor;
}

export const AVAILABLE_TEMPLATES = [
  "morning_brief",
  "risk_watch",
  "trade_review",
] as const satisfies readonly TemplateKey[];
export type AvailableTemplateKey = (typeof AVAILABLE_TEMPLATES)[number];

export function isAvailableTemplate(key: TemplateKey): key is AvailableTemplateKey {
  return (AVAILABLE_TEMPLATES as readonly TemplateKey[]).includes(key);
}

export const TEMPLATE_COPY: Readonly<Record<AvailableTemplateKey, TemplateCopy>> = {
  morning_brief: {
    name: msg`Morning Brief`,
    when: msg`Every day 08:00`,
    blurb: msg`Prices, funding, your liquidation distances and headlines.`,
    summary: msg`Every morning: prices, funding and OI for majors and your coins, your liquidation distances, and up to 3 headlines with sources.`,
    instructions: msg`You are my morning market briefer for Hyperliquid. Be concise and factual, lead with what changed overnight, and flag anything that affects my open positions.`,
    routineName: msg`Daily morning brief`,
    task: msg`Every morning, write my brief with the morning-brief skill. Scope: BTC, ETH, SOL and every coin I hold.`,
  },
  risk_watch: {
    name: msg`Risk Watch`,
    when: msg`Every 5 minutes`,
    blurb: msg`Speaks up only when your account needs attention.`,
    summary: msg`Watches your account every 5 minutes: any position within 10% of liquidation, margin ratio at 0.8, position changes, and adverse funding on coins you hold. Writes an explanation only when something fires.`,
    instructions: msg`You are my risk watcher. When a check fires, explain what was crossed, how close the account is to liquidation, and which positions or open orders are involved. Stay calm and specific.`,
    routineName: msg`Account risk watch`,
    task: msg`When a check fires, run the risk-check skill on my whole account and explain the conditions that fired.`,
  },
  trade_review: {
    name: msg`Trade Review`,
    when: msg`Sundays 20:00`,
    blurb: msg`Your week’s fills, PnL, fees and what to look at next.`,
    summary: msg`Every Sunday evening: your week’s fills, realized PnL, fees and funding by coin, plus up to 3 actionable observations.`,
    instructions: msg`You are my weekly trading reviewer. Base every number on my actual fills and account history, and keep observations actionable.`,
    routineName: msg`Weekly trade review`,
    task: msg`Every Sunday, write my trade review with the trade-review skill. Period: the past 7 days, all coins.`,
  },
};

/** bot 由哪个模板建出（`BotView.templateKey`）→ 该模板的文案；自建 / 已下架模板为 null。 */
export function templateCopyOf(key: TemplateKey | null): TemplateCopy | null {
  return key !== null && isAvailableTemplate(key) ? TEMPLATE_COPY[key] : null;
}
