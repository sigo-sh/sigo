import { z } from "zod";

import { ModelSlotSchema } from "@sigla/agent-tooling";

import {
  ROUTINE_NAME_MAX_LENGTH,
  ROUTINE_TASK_MAX_LENGTH,
  type Routine,
} from "../domain/entities/routine";
import type { RoutineRunView } from "../domain/value-objects/routine/hostVocab";
import {
  CHECK_UNAVAILABLE_AFTER_FAILURES,
  type RoutineAutoTradeView,
  type RoutineView,
  type RoutineViewBlocker,
} from "../domain/value-objects/routine/routineProtocol";
import { TriggerSchema } from "../domain/value-objects/routine/trigger";
import type { RoutineWebhookView } from "../domain/value-objects/routine/webhookDelivery";

// Routine 增改与模板实例化请求的校验、Routine 的线上视图（SIGLA-1660 / 1661）。长度上限与 DDL CHECK 对齐；文本去首尾空白
// 后再量。触发器两种都收（条件触发器的币种存在性在 `RoutineService` 用当次 meta 校验）。

export const RoutineNameSchema = z.string().trim().min(1).max(ROUTINE_NAME_MAX_LENGTH);
export const RoutineTaskSchema = z.string().trim().min(1).max(ROUTINE_TASK_MAX_LENGTH);

/** `POST /bots/:botId/routines`：表单自建。缺省对话槽、开着。 */
export const CreateRoutineRequestSchema = z.strictObject({
  name: RoutineNameSchema,
  task: RoutineTaskSchema,
  trigger: TriggerSchema,
  modelSlot: ModelSlotSchema.default("chat"),
  enabled: z.boolean().default(true),
  /** 「允许使用你的电脑」（SIGLA-2259）：null = 关；非空须是当前存在的一台电脑（`desktopNodeId`）。 */
  desktopNodeId: z.string().trim().min(1).max(128).nullable().default(null),
});

/** `PATCH /bots/:botId/routines/:routineId`：至少给一项；`enabled` 就是用户的开 / 关。 */
export const UpdateRoutineRequestSchema = z
  .strictObject({
    name: RoutineNameSchema.optional(),
    task: RoutineTaskSchema.optional(),
    trigger: TriggerSchema.optional(),
    modelSlot: ModelSlotSchema.optional(),
    enabled: z.boolean().optional(),
    desktopNodeId: z.string().trim().min(1).max(128).nullable().optional(),
  })
  .refine((patch) => Object.values(patch).some((value) => value !== undefined), {
    message: "nothing to update",
  });

export type CreateRoutineRequest = z.output<typeof CreateRoutineRequestSchema>;
export type UpdateRoutineRequest = z.output<typeof UpdateRoutineRequestSchema>;

/** 只取授权现值里下发给壳的那几个字段（执行环境的授权现值带 `routineId` 等，不外泄）。 */
function autoTradeViewOf(grant: RoutineAutoTradeView): RoutineAutoTradeView {
  return {
    budgetUsd: grant.budgetUsd,
    spentUsd: grant.spentUsd,
    remainingUsd: grant.remainingUsd,
    exhausted: grant.exhausted,
    since: grant.since,
  };
}

/**
 * `lastRun` = 该 Routine 最近一次产生的 Run（新到旧的第一个）；`grant` = 执行环境里的交易授权现值（没开 / 读不到为 null）；
 * `blocker` = 现算不生效原因（SIGLA-1671，由调用方用 `routineViewBlocker` 算好；关着恒 null）。
 */
export function toRoutineView(
  routine: Routine,
  lastRun: RoutineRunView | null,
  grant: RoutineAutoTradeView | null,
  blocker: RoutineViewBlocker | null,
  webhook: RoutineWebhookView | null = null,
  /** 执行环境读不到授权（SIG-47）：`autoTrade` 此时为 null 但不代表没开。 */
  autoTradeUnavailable = false,
): RoutineView {
  return {
    routineId: routine.routineId,
    botId: routine.botId,
    name: routine.name,
    task: routine.task,
    trigger: routine.trigger,
    modelSlot: routine.modelSlot,
    enabled: routine.enabled,
    blocker,
    nextFireAt: routine.nextFireAt,
    lastRun:
      lastRun === null
        ? null
        : {
            runId: lastRun.runId,
            status: lastRun.status,
            failureReason: lastRun.failureReason,
            startedAt: lastRun.startedAt,
          },
    lastCheckedAt: routine.lastCheckedAt,
    lastError: routine.lastError,
    checkUnavailable: routine.checkFailures >= CHECK_UNAVAILABLE_AFTER_FAILURES,
    autoTrade: grant === null ? null : autoTradeViewOf(grant),
    autoTradeUnavailable,
    taskUntrusted: routine.taskSource.untrusted,
    desktopNodeId: routine.desktopNodeId,
    webhook,
    createdAt: routine.createdAt,
    updatedAt: routine.updatedAt,
  };
}
