// Routine 端点（SIGLA-1660）的失败归一与「测试来件」结局类型。线上形状由 `@sigla/bot/contract` 派生（SIG-228），这里不再手写解码。
import type { WebhookInactiveReason } from "../../domain/calculators/routine/webhookIntake";
import type { RoutineWriteError } from "../../domain/value-objects/routine/routineProtocol";

export type BotRoutineFailure =
  | RoutineWriteError
  /** 开 / 调高「允许自动下单」只在手机会话（执行环境判，SIG-91）。 */
  | "phone_required"
  /** 自带 key 不可用（没接 / 失效 / 余额耗尽）：模板可看不可启用。 */
  | "credential_unavailable"
  /** 托管额度今日已用完（SIGLA-1949）：模板可看不可启用，重置后再试。 */
  | "allowance_exhausted"
  | "bot_not_found"
  | "validation_error"
  | "session_invalid"
  | "paused"
  | "unknown";

export class BotRoutineError extends Error {
  readonly failure: BotRoutineFailure;

  constructor(failure: BotRoutineFailure) {
    super(`Bot routine request failed: ${failure}`);
    this.name = "BotRoutineError";
    this.failure = failure;
  }
}

/** 一次读写失败落成的原因码（mutation / query 的 error 交给界面挑文案）。null = 没出错。 */
export function routineFailureOf(error: unknown): BotRoutineFailure | null {
  if (error == null) return null;
  return error instanceof BotRoutineError ? error.failure : "unknown";
}

/** 「发一条测试来件」的结局（SIGLA-2441）：接受 / 窗口内重复都给 runId；Routine 不生效带对外 reason。 */
export type WebhookTestOutcome =
  | { readonly kind: "accepted" | "duplicate"; readonly deliveryId: string; readonly runId: string }
  | { readonly kind: "inactive"; readonly reason: WebhookInactiveReason };
