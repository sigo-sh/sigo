// @sigla/routines 的 `.` 门（两壳 headless）：Routine 的类型 + 管理 hook + runtime slot。ADR-0323 §5：只导出类型、`use*`、`*RuntimeSlot`；
// 纯函数 / 常量在 `/shell` 门，服务端在 `/server` 门。
export type { Condition, ConditionKind } from "./domain/value-objects/routine/condition";
export type {
  ConditionTrigger,
  ScheduleTrigger,
  Trigger,
  WebhookTrigger,
} from "./domain/value-objects/routine/trigger";
export type {
  RoutineWebhookAddress,
  RoutineWebhookView,
  RunDelivery,
  WebhookDayNoticeKind,
  WebhookDeliveryOutcome,
  WebhookDeliveryView,
} from "./domain/value-objects/routine/webhookDelivery";
export type {
  WebhookDedupeSource,
  WebhookInactiveReason,
} from "./domain/calculators/routine/webhookIntake";
export type {
  WebhookExtras,
  WebhookParseNote,
  WebhookSignal,
} from "./domain/value-objects/routine/webhookSignal";
export type {
  RoutineAutoTradeView,
  RoutineDetailView,
  RoutineLastRunView,
  RoutineView,
  RoutineViewBlocker,
  RoutineWriteError,
} from "./domain/value-objects/routine/routineProtocol";
export type { RoutineInput, BotRoutineApi } from "./infrastructure/client/botRoutineApi";
export type { BotRoutineFailure, WebhookTestOutcome } from "./infrastructure/client/routineWire";
export type { CreatedRoutine, RoutineGrantWriter } from "./headless/hooks/routine/useBotRoutines";
export type {
  CalendarAttendeeFilter,
  FundingSide,
  CheckInterval,
  ConditionDraft,
  ConditionTriggerDraft,
} from "./domain/calculators/routine/conditionDraft";
export type { ScheduleCadence, ScheduleDraft } from "./domain/calculators/routine/routineSchedule";
export type { RelativeDay } from "./domain/calculators/routine/routineTime";
export {
  useBotRoutines,
  useCreateRoutine,
  useUpdateRoutine,
  useDeleteRoutine,
  useGenerateWebhookAddress,
  useRevokeWebhookAddress,
  useSendTestWebhookDelivery,
  useWebhookDeliveries,
} from "./headless/hooks/routine/useBotRoutines";
export { useChecksUnavailable } from "./headless/hooks/routine/useChecksUnavailable";
export {
  useWebhookNotices,
  type WebhookThreadNotice,
} from "./headless/hooks/routine/useWebhookNotices";
export type { CheckError } from "./domain/value-objects/routine/routineEnums";
export type {
  CalendarHitEvent,
  EmailHitMessage,
  RunHit,
} from "./domain/value-objects/routine/runHit";
export type {
  RoutineOwnerStatus,
  RoutineRunToolCallView,
  RoutineRunView,
} from "./domain/value-objects/routine/hostVocab";
export type {
  RoutineProposalResult,
  RoutineUpdateProposalResult,
  RoutineUpdateRejection,
} from "./domain/value-objects/routine/proposalProtocol";
export type {
  ConnectorChoice,
  ConnectorConnectionStatus,
  ConnectorGrantLevel,
} from "./domain/value-objects/routine/connectorFacts";
export type { OwnerSessionRef, RoutinesRuntime } from "./infrastructure/client/routinesRuntime";
export { routinesRuntimeSlot, useRoutinesRuntime } from "./headless/providers/routinesRuntimeSlot";

// Routine 提案确认卡 + 回执卡的读模型类型（SIG-234 从核心迁来）
export type {
  ProposedRoutine,
  ProposedRoutineRevision,
  ProposedRoutineUpdate,
  RoutineCard,
  RoutineProposalCard,
  RoutineReceiptCard,
  RoutineRejection,
  RoutineUpdateProposalCard,
  RoutineWebhookChange,
} from "./application/client/routineProposalModel";
