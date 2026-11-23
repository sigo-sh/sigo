import { BOT_TEMPLATES, type BotTemplate } from "@sigla/bot/server";
import { TEMPLATE_ROUTINE_TRIGGERS, type RoutineTemplate } from "@sigla/routines/server";

// 官方 bot 模板的完整形状（ADR-0327 规则四）：核心的模板常量（身份 / 职能说明 / 头像 / Routine 文案 / 官方 skill）+ routines 预置的触发器，按 key 拼。
// 实例化（核心 Bot + 连接授予 + 官方 skill + Routine）与 routines 的模板 Routine 都吃这一份。

export type OwnerTemplate = BotTemplate & RoutineTemplate;

export function ownerTemplateOf(template: BotTemplate): OwnerTemplate {
  return {
    ...template,
    routine: {
      ...template.routine,
      trigger: TEMPLATE_ROUTINE_TRIGGERS[template.key],
    },
  };
}

export const OWNER_TEMPLATES: readonly OwnerTemplate[] = BOT_TEMPLATES.map(ownerTemplateOf);
