// @sigla/routines 的 `/shell` 门（两壳 + 核心的非渲染代码，React-free、无存储 / node 依赖）：纯函数、词表、协议常量、线上解码。
export {
  MAX_COIN_LENGTH,
  calendarConditionConnections,
  conditionTriggerOf,
  defaultConditionDraft,
  defaultConditionTriggerDraft,
  draftOfConditionTrigger,
  emailConditionConnections,
  withKind,
} from "./domain/calculators/routine/conditionDraft";
export { nextTriggerAt } from "./domain/calculators/routine/nextTriggerAt";
export {
  ISO_WEEKDAYS,
  dateOfTime,
  defaultScheduleDraft,
  deviceTimeZone,
  draftOf,
  nextFireOf,
  splitTime,
  timeOfDate,
  timeZoneOptions,
  triggerOf,
} from "./domain/calculators/routine/routineSchedule";
export { relativeDay } from "./domain/calculators/routine/routineTime";
export { webhookAddressRedactedOf } from "./domain/calculators/routine/webhookAddressRedaction";
export { ROUTINE_NAME_MAX_LENGTH, ROUTINE_TASK_MAX_LENGTH } from "./domain/entities/routine";
export { LIST_ROUTINES_TOOL } from "./domain/value-objects/routine/routineProtocol";
export {
  TRADINGVIEW_MESSAGE_TEMPLATE,
  webhookSignalEntries,
} from "./domain/value-objects/routine/webhookSignal";
export { BotRoutineError, routineFailureOf } from "./infrastructure/client/routineWire";
export { createBotRoutineApi } from "./infrastructure/client/botRoutineApi";
export {
  CALENDAR_ATTENDEE_FILTERS,
  CHECK_ERRORS,
  CHECK_INTERVALS_MIN,
  CONDITION_KINDS,
  CONNECTOR_CONDITION_KINDS,
  EMAIL_SENDER_PATTERN,
  FUNDING_SIDES,
  MAX_CALENDAR_LEAD_MIN,
  MAX_CALENDARS_PER_CONDITION,
  MAX_CONDITIONS_PER_ROUTINE,
  MAX_EMAIL_SENDERS,
  MAX_FUNDING_HOURLY_PCT,
  MAX_HIT_EMAILS,
  MAX_HIT_EVENTS,
  SCHEDULE_CADENCES,
  type CheckError,
} from "./domain/value-objects/routine/routineEnums";
export {
  CHECK_UNAVAILABLE_AFTER_FAILURES,
  ROUTINE_RECENT_RUNS,
  ROUTINE_WRITE_ERRORS,
  sameTrigger,
} from "./domain/value-objects/routine/routineProtocol";
export {
  PROPOSE_ROUTINE_TOOL,
  PROPOSE_ROUTINE_UPDATE_TOOL,
  ROUTINE_UPDATE_REJECTIONS,
} from "./domain/value-objects/routine/proposalProtocol";
export { decodeCondition, decodeHits, decodeTrigger } from "./infrastructure/wire/triggerWire";
export { decodeRunDelivery } from "./infrastructure/wire/deliveryWire";
export { RunHitSchema } from "./domain/value-objects/routine/runHit";
export { ownerSchedulable } from "./domain/value-objects/routine/hostVocab";
export {
  TEMPLATE_ROUTINE_TRIGGERS,
  type RoutineTemplateKey,
  type TemplateTrigger,
} from "./domain/value-objects/routine/templateTriggers";
export type {
  CalendarHitEvent,
  EmailHitMessage,
  RunHit,
} from "./domain/value-objects/routine/runHit";

// Routine 提案确认卡 + 回执卡的读模型（SIG-234 从核心迁来，两壳按 tool 调用顺序与其它 context 的卡合起来渲染）
export {
  routineProposalsOf,
  routineReceiptCardsOf,
} from "./application/client/routineProposalModel";

// 模板实例化的客户端（SIG-234：核心的 `useStartTemplate` 由壳交进来）
export { TEMPLATE_INSTANTIATION_CLIENT } from "./infrastructure/client/templateInstantiationClient";
