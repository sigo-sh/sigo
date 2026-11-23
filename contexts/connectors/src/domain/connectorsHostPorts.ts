import type { SkillInContext, TaintSource } from "@sigla/agent-tooling";
import type { ApprovalDecider, ApprovalStatus } from "@sigla/approval-protocol";

// connectors 要核心（bot）与审批 / 审计 / 线程这些事实时的端口（ADR-0327 规则一：本 context 声明端口，`apps/bot` 的组合根实现并注入）。
// 全是结构类型：核心的 `Approval` / `AuditEvent` / `ApprovalService` 结构上满足它们，connectors 不 import 核心。

/** 审计阶段（connectors 写入的那几个；核心的 `AuditStage` 是超集）。 */
export type ConnectorAuditStage =
  | "intent_created"
  | "gated"
  | "approved"
  | "denied"
  | "expired"
  | "submitted"
  | "settled"
  | "unresolved"
  | "recovered"
  | "connection_created"
  | "connection_reauthorized"
  | "connection_disconnected"
  | "connection_revoke_failed"
  | "connection_grant_changed"
  | "mcp_server_reviewed";

/** 审计落点：核心的 `AuditEventRepository` 满足它。`botId` = null 是所有者级事件。 */
export interface ConnectorAuditPort {
  append(input: {
    readonly botId: string | null;
    readonly approvalId: string | null;
    readonly stage: ConnectorAuditStage;
    readonly detail: Readonly<Record<string, unknown>>;
  }): void;
}

/** Bot 名单：connectors 只问「这个 bot 还在不在」（授予 / 授权前的存在性检查）。 */
export interface ConnectorBotDirectoryPort {
  get(botId: string): unknown;
}

/** 对外写闸给的理由码（核心的 `ApprovalReasonCode` 是超集；确认卡据此标注「为什么要你确认」）。 */
export type ExternalWriteReasonCode =
  | "external_send"
  | "own_write_confirmation"
  | "custom_endpoint"
  | "own_write_daily_cap"
  | "own_write_shared_target"
  | "tainted_context"
  | "tainted_payload"
  | "tainted_run_cap"
  | "tainted_mcp_args";

/** 一张对外写（或授予提案）审批里 connectors 用到的字段（核心 `Approval` 的结构子集）。 */
export interface ConnectorApprovalFacts {
  readonly id: string;
  readonly botId: string | null;
  readonly kind: string;
  readonly action: string;
  readonly intentHash: string;
  readonly intent: unknown;
  readonly preview: unknown;
  readonly sourceRunId: string | null;
  readonly taintSources: readonly TaintSource[];
  readonly skillsInContext: readonly SkillInContext[];
  readonly status: ApprovalStatus;
  readonly decidedBy: ApprovalDecider | null;
}

/** 审批读面：执行账本回读时按 id 取审批。 */
export interface ConnectorApprovalReadPort {
  get(approvalId: string): ConnectorApprovalFacts | null;
}

/** 建一张对外写审批的入参（核心 `ApprovalRequest` 的子集）。 */
export interface ExternalWriteApprovalRequest {
  readonly botId: string | null;
  readonly kind: "external_write";
  readonly action: string;
  readonly intent: unknown;
  readonly preview?: unknown;
  readonly reasonCodes?: readonly ExternalWriteReasonCode[];
  readonly source?: string;
  readonly sourceRunId: string | null;
  readonly sourceToolCallId: string;
  readonly taintSources: readonly TaintSource[];
  readonly skillsInContext?: readonly SkillInContext[];
  readonly ttlMs?: number;
}

/**
 * 对外写管线要审批服务做的事（核心 `ApprovalService` + 回执模块实现）：建卡（意图哈希去重）、闸内自动档当场放行，
 * 以及给模型的即时输出（模型可见的回执文字归核心的 `approvalReceipts`，不在本 context 复制一份）。
 */
export interface ExternalWriteApprovalPort {
  request(
    input: ExternalWriteApprovalRequest,
  ): Promise<{ readonly approval: ConnectorApprovalFacts; readonly duplicate: boolean }>;
  executeWithinPolicy(
    input: ExternalWriteApprovalRequest,
    onCreated: (approval: ConnectorApprovalFacts) => void,
  ): Promise<{ readonly approval: ConnectorApprovalFacts; readonly duplicate: boolean }>;
  awaitingOutput(approval: ConnectorApprovalFacts, duplicate: boolean): unknown;
  executedWithinPolicyOutput(approval: ConnectorApprovalFacts): unknown;
}
