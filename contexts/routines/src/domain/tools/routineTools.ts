import { z } from "zod";

import type { ModelSlot } from "@sigla/agent-tooling";

import type { Routine } from "../entities/routine";
import type { Trigger } from "../value-objects/routine/trigger";

// `list_routines`（SIGLA-2018，ADR-0242 §11）：只读列出本 bot 的 Routine，给 `propose_routine_update` 找 id 和现文（`task` 整段
// 替换，模型得先看到原文）。所有者自己的数据，不打污染；只给 user 来源（Routine Run 改不了 Routine，也就不必看）。

export const ListRoutinesInputSchema = z.strictObject({});

export const LIST_ROUTINES_DESCRIPTION =
  "List this bot's routines with their id, name, whether they are on, what they do each run (`task`), when they run (`trigger`) and their model slot. Use it before `propose_routine_update`, or when the user asks what routines they have.";

export interface ListedRoutine {
  readonly routineId: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly task: string;
  readonly trigger: Trigger;
  readonly modelSlot: ModelSlot;
  /** 只有 webhook Routine 有（ADR-0305 §10）：只给有没有地址与最近一封来件时间，令牌 / 掩码 / 版本都不给模型。 */
  readonly webhook?: ListedRoutineWebhook;
}

export interface ListedRoutineWebhook {
  readonly hasAddress: boolean;
  readonly lastDeliveryAt: string | null;
}

export interface ListRoutinesOutput {
  readonly routines: readonly ListedRoutine[];
}

/** 出参：自动下单预算 / 排程内部状态不给模型（它改不了，也不该据此推理）。`webhookOf` 只对 webhook Routine 调。 */
export function listRoutinesOutput(
  routines: readonly Pick<
    Routine,
    "routineId" | "name" | "enabled" | "task" | "trigger" | "modelSlot"
  >[],
  webhookOf: (routineId: string) => ListedRoutineWebhook,
): ListRoutinesOutput {
  return {
    routines: routines.map(({ routineId, name, enabled, task, trigger, modelSlot }) => {
      const listed = {
        routineId,
        name,
        enabled,
        task,
        trigger,
        modelSlot,
      };
      if (trigger.type !== "webhook") return listed;
      // 只挑两个字段：视图里的末 4 位 / key 版本不进模型
      const { hasAddress, lastDeliveryAt } = webhookOf(routineId);
      return { ...listed, webhook: { hasAddress, lastDeliveryAt } };
    }),
  };
}
