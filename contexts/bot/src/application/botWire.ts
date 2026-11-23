import { z } from "zod";

import { isBotUnread } from "../domain/calculators/threadSummary";
import { BOT_INSTRUCTIONS_MAX_LENGTH, BOT_NAME_MAX_LENGTH, type Bot } from "../domain/entities/bot";
import type { Run, RunToolCall } from "../domain/entities/run";
import { BOT_AVATAR_COLORS, BOT_AVATAR_SHAPES } from "../domain/value-objects/botAvatar";
import type { BotView, RunView } from "../domain/value-objects/chatProtocol";

// bot 增改请求的校验与线上视图（SIGLA-1656）：HTTP 面进出的形状都在这里。长度上限与 DDL CHECK 对齐；名字去首尾空白后再量。

const NameSchema = z.string().trim().min(1).max(BOT_NAME_MAX_LENGTH);
const InstructionsSchema = z.string().max(BOT_INSTRUCTIONS_MAX_LENGTH);
export const BotAvatarSchema = z.strictObject({
  shape: z.enum(BOT_AVATAR_SHAPES),
  color: z.enum(BOT_AVATAR_COLORS),
});

/** `POST /bots`：自建 bot（名字 + 职能说明 + 头像）。没接模型也能建；不给头像由服务端随机。 */
export const CreateBotRequestSchema = z.strictObject({
  name: NameSchema,
  instructions: InstructionsSchema.default(""),
  avatar: BotAvatarSchema.optional(),
});

/** `PATCH /bots/:botId`：改名字 / 职能说明 / 头像 / 静音通知，至少给一个。 */
export const UpdateBotRequestSchema = z
  .strictObject({
    name: NameSchema.optional(),
    instructions: InstructionsSchema.optional(),
    avatar: BotAvatarSchema.optional(),
    notificationsMuted: z.boolean().optional(),
  })
  .refine(
    (patch) =>
      patch.name !== undefined ||
      patch.instructions !== undefined ||
      patch.avatar !== undefined ||
      patch.notificationsMuted !== undefined,
    { message: "nothing to update" },
  );

export type CreateBotRequest = z.output<typeof CreateBotRequestSchema>;
export type UpdateBotRequest = z.output<typeof UpdateBotRequestSchema>;

/** 线程「运行详情」一次最多拉多少个 Run。 */
export const RUN_LIST_MAX_LIMIT = 200;

export function toBotView(bot: Bot): BotView {
  return {
    botId: bot.botId,
    name: bot.name,
    instructions: bot.instructions,
    avatar: bot.avatar,
    templateKey: bot.templateKey,
    notificationsMuted: bot.notificationsMuted,
    lastMessageAt: bot.lastMessageAt,
    lastMessagePreview: bot.lastMessagePreview,
    unread: isBotUnread(bot),
    createdAt: bot.createdAt,
    updatedAt: bot.updatedAt,
  };
}

/** 运行详情只出元数据（SIGLA-1646「复制诊断信息」同源），不含任何对话内容；托管 Run 也不含模型与美元花费。 */
export function toRunView(run: Run, toolCalls: readonly RunToolCall[] = []): RunView {
  return {
    runId: run.runId,
    source: run.source,
    routineId: run.routineId,
    status: run.status,
    failureReason: run.failureReason,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    modelSlot: run.modelSlot,
    // 托管 Run 的 provider / 模型 id 只留在库里对账排障，不上 wire（ADR-0239 §3）；按 Run 自己记的接入方式判。
    provider: run.modelAccess === "hosted" ? null : run.provider,
    modelId: run.modelAccess === "hosted" ? null : run.modelId,
    inputTokens: run.inputTokens,
    outputTokens: run.outputTokens,
    cachedTokens: run.cachedTokens,
    // 托管 Run 的美元花费同理只留库里（用量口径是额度比例，SIGLA-2030）。
    costEstimateUsd: run.modelAccess === "hosted" ? null : run.costEstimateUsd,
    // 占套餐额度只属于用户自己的订阅（ADR-0287 §8）；托管 Run 不下发（SIG-40 前托管 Go 行库里记过）
    planAllowanceUsd: run.modelAccess === "hosted" ? null : run.planAllowanceUsd,
    toolCallCount: run.toolCallCount,
    searchCount: run.searchCount,
    readUntrusted: run.readUntrusted,
    toolCalls: toolCalls.map((call) => ({
      seq: call.seq,
      tool: call.tool,
      ok: call.ok,
      errorCode: call.errorCode,
      durationMs: call.durationMs,
      sourceUrls: call.sourceUrls,
    })),
    hits: run.hits,
    firstMessageId: run.firstMessageId,
    lastMessageId: run.lastMessageId,
  };
}
