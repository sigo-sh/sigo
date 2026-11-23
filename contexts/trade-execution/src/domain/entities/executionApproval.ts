import type { SkillInContext, TaintSource } from "@sigla/agent-tooling";
import type { ApprovalDecider, ApprovalStatus } from "@sigla/approval-protocol";

/** 执行环境持有的审批种类：资金写 `venue_write`；开实盘 `live_deployment`（SIG-90，手机批准后写名册）。 */
export type ExecutionApprovalKind = "venue_write" | "live_deployment";

/**
 * 交易执行环境持有的审批（ADR-0320 §5，SIG-88 / SIG-90）：`venue_write` 与 `live_deployment` 两种。写管线读它的子集
 *（`VenueWriteApproval`）；`version` 每次状态迁移加一，随 `approval.changed` 外发（投影方按它去重、只前进）。
 */
export interface ExecutionApproval {
  readonly id: string;
  readonly kind: ExecutionApprovalKind;
  /** 提出它的 bot；策略部署来源为 null。 */
  readonly botId: string | null;
  /** 来源 Run 所属 Routine（自动下单预算按它现算已花）；非 Routine 来源为 null。 */
  readonly routineId: string | null;
  /** 策略部署来源时的部署；bot 来源为 null。 */
  readonly sourceDeploymentId: string | null;
  readonly action: string;
  readonly intentHash: string;
  readonly intent: unknown;
  readonly preview: unknown;
  readonly sourceRunId: string | null;
  readonly sourceToolCallId: string;
  readonly reasonCodes: readonly string[];
  readonly taintSources: readonly TaintSource[];
  readonly skillsInContext: readonly SkillInContext[];
  /** 过期时刻（epoch ms）。 */
  readonly deadline: number;
  readonly status: ApprovalStatus;
  readonly result: unknown;
  readonly decidedBy: ApprovalDecider | null;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly resolvedAt: string | null;
}
