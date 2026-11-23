import type { ModelSlot, RunFailureReason, RunSource, RunStatus } from "@sigla/agent-tooling";

import type { RunHit } from "./runHit";

// routines 从宿主（核心 bot）读到的事实的形状（ADR-0327 规则一：能力 context 不依赖核心）。核心的 `RunView` / 所有者状态 / 入口放行结论与它们结构兼容，
// 但 routines 不引用核心；零运行时依赖，经 `.` 门进两壳。

/** 所有者状态（与核心的 `OwnerStatus` 同值）：活跃 / 已停用（本人）/ 休眠（系统）。 */
export type RoutineOwnerStatus = "active" | "stopped" | "dormant";

/** 入口放行结论（与核心的 `BotAccess` 同值）：全局 kill switch 是唯一的平台级闸。 */
export type RoutineAccess = "paused" | "ok";

/** 所有者现在能不能被排程 / 检查：没有所有者行（还没建）按活跃，其余只有活跃才行。 */
export function ownerSchedulable(status: RoutineOwnerStatus | null): boolean {
  return status === null || status === "active";
}

/** 运行详情里的一次 tool 调用（与核心的 `RunToolCallView` 同形）。 */
export interface RoutineRunToolCallView {
  readonly seq: number;
  readonly tool: string;
  readonly ok: boolean;
  readonly errorCode: string | null;
  readonly durationMs: number;
  readonly sourceUrls: readonly string[] | null;
}

/** Routine 详情里的一个 Run（与核心的 `RunView` 同形；详情页「最近 20 个 Run」）。 */
export interface RoutineRunView {
  readonly runId: string;
  readonly source: RunSource;
  readonly routineId: string | null;
  readonly status: RunStatus;
  readonly failureReason: RunFailureReason | null;
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly modelSlot: ModelSlot;
  readonly provider: string | null;
  readonly modelId: string | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedTokens: number;
  readonly costEstimateUsd: string | null;
  readonly planAllowanceUsd: string | null;
  readonly toolCallCount: number;
  readonly searchCount: number;
  readonly readUntrusted: boolean;
  readonly toolCalls: readonly RoutineRunToolCallView[];
  readonly hits: readonly RunHit[] | null;
  readonly firstMessageId: string | null;
  readonly lastMessageId: string | null;
}

/** 来源 Run 的持久污染位（判 task / 引用来源可信与否）。 */
export interface RoutineSourceRunFacts {
  readonly tainted: boolean;
  readonly customContext: boolean;
}

/** 派活被拒的原因（与核心聊天协议的拒绝原因同值，去掉 `service_unavailable`）。 */
export const RUN_REJECT_REASONS = [
  "no_credential",
  "invalid_key",
  "out_of_credit",
  "allowance_exhausted",
  "hosted_unavailable",
  "owner_storage_full",
] as const;
export type RunRejectReason = (typeof RUN_REJECT_REASONS)[number];
