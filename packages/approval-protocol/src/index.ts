// @sigla/approval-protocol（ADR-0321）：通用审批协议。只认生命周期，种类 / 理由码 / TTL / 执行什么归各能力 context 用
// `ApprovalKindSpec` 声明。React-free，只依赖 zod。

export {
  APPROVAL_OUTCOMES,
  APPROVAL_STATUS_RANK,
  APPROVAL_STATUSES,
  approvalOutcomeSchema,
  approvalStatusSchema,
  isApprovalOutcome,
} from "./status";
export type { ApprovalOutcome, ApprovalStatus } from "./status";

export { nextApproval } from "./transitions";
export type { ApprovalEvent, ApprovalState } from "./transitions";

export { canonicalIntent, intentHashOf } from "./intent";

export {
  APPROVAL_DECIDERS,
  approvalDeciderSchema,
  isEditable,
  SETTLEMENT_SURFACES,
  settlementSurfaceSchema,
  settleOnOf,
} from "./settlement";
export type {
  ApprovalActionOverride,
  ApprovalDecider,
  ApprovalKindSpec,
  ApprovalKindSpecs,
  SettlementSurface,
} from "./settlement";

export {
  APPROVAL_AUTHORITIES,
  approvalChangedEventSchema,
  approvalProjectionSchema,
  approvalRefSchema,
} from "./projection";
export type {
  ApprovalAuthority,
  ApprovalChangedEvent,
  ApprovalProjection,
  ApprovalRef,
} from "./projection";

export { ApprovalLifecycle } from "./lifecycle";
export type {
  AnswerError,
  AnswerResult,
  ApprovalExecution,
  ApprovalExecutor,
  ApprovalFailureReason,
  ApprovalLifecycleDeps,
  ApprovalRecord,
  ApprovalRecoverer,
  ApprovalRepositoryPort,
  ApprovalTransition,
  OpenApprovalInput,
  OpenApprovalStore,
} from "./lifecycle";
