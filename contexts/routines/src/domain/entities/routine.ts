import { z } from "zod";

import type { ModelSlot } from "@sigla/agent-tooling";

import type { CheckError } from "../value-objects/routine/routineEnums";
import type { Trigger } from "../value-objects/routine/trigger";

export const ROUTINE_NAME_MAX_LENGTH = 40;
export const ROUTINE_TASK_MAX_LENGTH = 2000;

export interface Routine {
  readonly routineId: string;
  readonly botId: string;
  readonly name: string;
  /** 要 bot 去做的事。 */
  readonly task: string;
  readonly trigger: Trigger;
  readonly modelSlot: ModelSlot;
  /** 用户开关；是否「生效」另由凭证 / 所有者状态 / 全局暂停合取，不改写此字段。 */
  readonly enabled: boolean;
  readonly nextFireAt: string | null;
  readonly lastCheckedAt: string | null;
  readonly lastError: CheckError | null;
  readonly lastPushedAt: string | null;
  /** 条件检查连续失败次数（成功清零）：退避的指数、「检查暂时不可用」提示的依据。 */
  readonly checkFailures: number;
  /** task 从哪来（SIGLA-2027）：对话确认卡落库的记提出它的 Run 与可信判定；表单自建 / 用户在表单里改过 task = 用户写的。 */
  readonly taskSource: RoutineTaskSource;
  /**
   * 「允许使用你的电脑」（SIGLA-2259，规格 §6，ADR-0267 §2 / ADR-0274 §9）：null = 关，否则是绑定的一台电脑的 `nodeId`。
   * 绑定的电脑被移除后保留原 id（不改写 Routine），可见条件随之不成立。
   */
  readonly desktopNodeId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * Routine task 的来源（SIGLA-2027，ADR-0242 §11）。`untrusted` 在批准确认卡那一刻判定（`proposedTaskUntrusted`）：提案时上下文
 * 污染（含传递污染）/ 端点来源，或查不到来源 Run。不可信的 task 让该 Routine 的 Run 按污染处理、写意图一律人审，直到用户在表单里
 * 亲手改过 task。
 */
export interface RoutineTaskSource {
  /** 提出这份 task 的 Run；用户写的 / 查不到为 null。 */
  readonly sourceRunId: string | null;
  readonly untrusted: boolean;
}

/** 用户自己写的 task（表单自建、模板实例化、表单里改过 task）。 */
export const USER_TASK_SOURCE: RoutineTaskSource = { sourceRunId: null, untrusted: false };

/** Routine 来源可信只看 task（ADR-0370 §8）：task 不可信 ⇒ 该 Routine 的 Run 按污染处理、写意图人审。 */
export function routineSourceUntrusted(routine: Pick<Routine, "taskSource">): boolean {
  return routine.taskSource.untrusted;
}

/**
 * 条件的上次读数（价格窗口起点 / 仓位异动对比）。具体字段归评估器（`EvaluatorSnapshotSchema`），这里只钉住「带 `v`
 * 版本号的 JSON 对象」这一条全局约定（SIGLA-1648 §0）。
 */
export const ConditionSnapshotSchema = z.looseObject({ v: z.int().positive() });
export type ConditionSnapshot = z.infer<typeof ConditionSnapshotSchema>;

/** 条件运行状态（`condition_states` 一行）：待命 + 基线待定 + 上次读数。 */
export interface ConditionState {
  readonly routineId: string;
  readonly idx: number;
  readonly armed: boolean;
  /** 恢复 / 唤醒后首检只定基线、不算命中（SIGLA-1624）。 */
  readonly baselinePending: boolean;
  readonly snapshot: ConditionSnapshot | null;
  readonly updatedAt: string;
}
