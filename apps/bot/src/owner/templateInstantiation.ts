import { z } from "zod";

import {
  BOT_INSTRUCTIONS_MAX_LENGTH,
  BOT_NAME_MAX_LENGTH,
  TemplateKeySchema,
  toBotView,
  type BotView,
  type ChatRejectReason,
} from "@sigla/bot/server";
import { DEFAULT_HL_GRANT, initialGrantsForNewBot } from "@sigla/connectors/server";
import {
  IanaTimeZoneSchema,
  RoutineNameSchema,
  RoutineTaskSchema,
  type RoutineService,
  type RoutineView,
  type RoutineWriteError,
} from "@sigla/routines/server";

import type { OwnerStores } from "./ownerStores";
import { OWNER_TEMPLATES, type OwnerTemplate } from "./ownerTemplates";

// 模板实例化（SIGLA-1660 / ADR-0327 规则四）：建 Bot + 初始授予 + 相关官方 skill 条目入库 + 预置 Routine，之后与模板脱钩。
// 跨 Bot / connectors / skills / routines 四个 context 的编排，故住组合根；Routine 那一半（校验 / 落库 / 排程）调 routines。

/**
 * `POST /bots/from-template`：`timeZone` = 设备时区（定时触发器的 `tz`）。`copy` = 按 App locale 翻好的模板文案
 *（模板常量是 en-US 源文兼 msgid，翻译只在 mobile 的 catalog 里）；不给就用源文。
 */
export const FromTemplateRequestSchema = z.strictObject({
  templateKey: TemplateKeySchema,
  timeZone: IanaTimeZoneSchema,
  copy: z
    .strictObject({
      name: z.string().trim().min(1).max(BOT_NAME_MAX_LENGTH),
      instructions: z.string().trim().max(BOT_INSTRUCTIONS_MAX_LENGTH),
      routineName: RoutineNameSchema,
      task: RoutineTaskSchema,
    })
    .optional(),
});
export type FromTemplateRequest = z.output<typeof FromTemplateRequestSchema>;

export type TemplateAccessRejection = Exclude<ChatRejectReason, "service_unavailable">;
export type TemplateInstantiationError = RoutineWriteError | TemplateAccessRejection;
export type TemplateInstantiationResult =
  | { readonly ok: true; readonly bot: BotView; readonly routine: RoutineView }
  | { readonly ok: false; readonly error: TemplateInstantiationError };

export interface TemplateInstantiationDeps {
  readonly db: OwnerStores;
  readonly routines: Pick<RoutineService, "instantiateTemplateRoutine">;
  /**
   * 「模型接入可用」的提交闸（`ModelAccessService.rejection`，ADR-0239 §1）：BYOK 看凭证、托管看额度。null = 放行。
   * 模板「可看不可启用」只看所有者自己的接入；托管熔断只让 Routine 不生效，不挡启用（SIGLA-1951）。
   */
  readonly accessRejection: () => Promise<TemplateAccessRejection | null>;
  /** 模板常量；只有「模板改了不影响已建 bot」的用例会换。 */
  readonly templates?: readonly OwnerTemplate[];
}

export class TemplateInstantiationService {
  private readonly deps: TemplateInstantiationDeps;

  constructor(deps: TemplateInstantiationDeps) {
    this.deps = deps;
  }

  async instantiate(
    request: FromTemplateRequest,
    limits: { readonly maxActive: number },
  ): Promise<TemplateInstantiationResult> {
    const { db } = this.deps;
    const accessRejected = await this.deps.accessRejection();
    if (accessRejected !== null) return { ok: false, error: accessRejected };
    const template = (this.deps.templates ?? OWNER_TEMPLATES).find(
      (item) => item.key === request.templateKey,
    );
    if (template === undefined) throw new Error(`unknown template ${request.templateKey}`);
    const copy = request.copy ?? {
      name: template.name,
      instructions: template.instructions,
      routineName: template.routine.name,
      task: template.routine.task,
    };
    let botView: BotView | null = null;
    const result = await this.deps.routines.instantiateTemplateRoutine(
      { templateKey: template.key, timeZone: request.timeZone, copy },
      limits,
      // 与建 Routine 之间没有 await：DO 把同一同步段里的写合成一次提交，不会只落下半个实例。
      () => {
        const bot = db.bots.create({
          name: copy.name,
          instructions: copy.instructions,
          avatar: template.avatar,
          templateKey: template.key,
          templateVersion: template.version,
        });
        db.connections.setGrants(
          initialGrantsForNewBot(db.connections.list(), bot.botId, DEFAULT_HL_GRANT),
        );
        // 相关官方 skill 加进所有者库（ADR-0307 §10，SIGLA-2494）：已在库里且为指定范围的把新 bot 加入集合，不在则新建、范围 = 该 bot。撞名 / 已下线加不进，
        // 实例化照常进行——官方目录里该条目保持待添加 / 不可用，Routine 本身不依赖它。
        for (const key of template.officialSkills) db.skills.addOfficialForBot(key, bot.botId);
        botView = toBotView(bot);
        return bot.botId;
      },
    );
    if (!result.ok) return { ok: false, error: result.error };
    // `provisionBot` 在 ok 路径上必已跑过（routines 先校验、后调它）
    if (botView === null) throw new Error("template instantiation: bot was not provisioned");
    return { ok: true, bot: botView, routine: result.routine };
  }
}
