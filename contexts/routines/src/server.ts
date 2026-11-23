// @sigla/routines 的 `/server` 门（Worker 壳与核心的服务端代码，无 React）：`/shell` 的超集 + 用例、仓储、tool 包、端口、迁移集。
export type {
  CreateRoutineInput,
  UpdateRoutineInput,
} from "./infrastructure/sqlite/repositories/RoutineRepository";
export type { SaveConditionStateInput } from "./infrastructure/sqlite/repositories/ConditionStateRepository";
export {
  ConditionSnapshotSchema,
  ROUTINE_NAME_MAX_LENGTH,
  ROUTINE_TASK_MAX_LENGTH,
  routineSourceUntrusted,
} from "./domain/entities/routine";
export type { ConditionSnapshot, ConditionState, Routine } from "./domain/entities/routine";
export { ConditionSchema } from "./domain/value-objects/routine/condition";
export type { Condition, ConditionKind } from "./domain/value-objects/routine/condition";
export {
  ConditionTriggerSchema,
  IanaTimeZoneSchema,
  ScheduleTriggerSchema,
  TriggerSchema,
} from "./domain/value-objects/routine/trigger";
export type {
  ConditionTrigger,
  ScheduleTrigger,
  Trigger,
} from "./domain/value-objects/routine/trigger";
// —— domain：公式 / 模板 ——
export { nextFireAt } from "./domain/calculators/routine/nextFireAt";
// —— 定时 Routine + 模板实例化（SIGLA-1660）：生效式、最小间隔、用例服务、请求校验与线上视图 ——
export {
  MIN_CHECK_INTERVAL_MIN,
  MIN_LLM_ROUTINE_INTERVAL_MIN,
  minimumIntervalMin,
  routineBlocker,
  routineViewBlocker,
  violatesMinimumInterval,
} from "./domain/calculators/routine/routineActivation";
export type {
  RoutineActivationInput,
  RoutineBlocker,
  RoutineModelAccess,
  RoutineViewBlocker,
} from "./domain/calculators/routine/routineActivation";
export {
  MAX_FIRE_LATENESS_MS,
  RoutineService,
  routineIntentOf,
  templateRoutineTrigger,
} from "./application/RoutineService";
export type {
  ConditionRoutinePorts,
  RoutineAlarms,
  RoutineFireContext,
  RoutineFireOutcome,
  RoutineLimits,
  RoutineServiceDeps,
  RoutineWriteResult,
  RoutineTemplate,
  RoutineTradeGrant,
  RoutineTradeGrants,
  FromTemplateRequest,
  TemplateRoutineResult,
  ProposalOrigin,
} from "./application/RoutineService";
export { webhookDuplicateBody, WebhookIntakeService } from "./application/WebhookIntakeService";
export type {
  WebhookAddressResult,
  WebhookDeliveryAcceptance,
  WebhookDeliveryRequest,
  WebhookDispatchContext,
  WebhookDispatchOutcome,
  WebhookIntakeLimits,
  WebhookIntakeServiceDeps,
  WebhookOversizedRequest,
  WebhookRequestMeta,
  WebhookTestDeliveryResult,
  WebhookTokenIssuer,
} from "./application/WebhookIntakeService";
export {
  CreateRoutineRequestSchema,
  RoutineNameSchema,
  RoutineTaskSchema,
  toRoutineView,
  UpdateRoutineRequestSchema,
} from "./application/routineWire";
export type { CreateRoutineRequest, UpdateRoutineRequest } from "./application/routineWire";
export {
  CHECK_UNAVAILABLE_AFTER_FAILURES,
  LIST_ROUTINES_TOOL,
  ROUTINE_RECENT_RUNS,
  ROUTINE_WRITE_ERRORS,
} from "./domain/value-objects/routine/routineProtocol";
export type {
  RoutineDetailView,
  RoutineLastRunView,
  RoutineView,
  RoutineWriteError,
} from "./domain/value-objects/routine/routineProtocol";
// —— 条件 Routine（SIGLA-1661）：检查节拍 / 去重读取 / 评估 / 失败退避、评估器与节拍公式、命中给模型的输入 ——
export { checkErrorOf, ConditionCheckService } from "./application/ConditionCheckService";
export type {
  CheckTickContext,
  CheckTickOutcome,
  CheckTicks,
  ConditionCheckServiceDeps,
  ConditionConnectorPorts,
  RoutineCheckOutcome,
} from "./application/ConditionCheckService";
export {
  evaluateCalendarUpcoming,
  withoutShortIdentifiers,
} from "./domain/calculators/routine/connector/calendarUpcoming";
export type { CalendarConnectionReading } from "./domain/calculators/routine/connector/calendarUpcoming";
export {
  conditionConnectionIds,
  conditionConnectionsUsable,
} from "./domain/calculators/routine/connector/conditionConnections";
export {
  evaluateEmailReceived,
  withoutSenders,
} from "./domain/calculators/routine/connector/emailReceived";
export { CONDITION_HYSTERESIS, evaluate } from "./domain/calculators/routine/conditionEvaluator";
export type {
  CheckReading,
  ConditionEvaluation,
} from "./domain/calculators/routine/conditionEvaluator";
export {
  checkSlotOffsetMs,
  isCheckDue,
  nextCheckAt,
} from "./domain/calculators/routine/checkCadence";
export { describeRoutineHits } from "./domain/value-objects/routine/routineHits";
// —— Routine 入站 webhook（SIGLA-2439，ADR-0305）——
export {
  deliveryTaints,
  describeWebhookDelivery,
  WEBHOOK_MAX_BODY_BYTES,
  webhookTaintSource,
} from "./domain/value-objects/routine/webhookDelivery";
export type { ParsedWebhookDelivery } from "./domain/value-objects/routine/webhookSignal";
export type {
  RoutineWebhookAddress,
  RoutineWebhookView,
  RunDelivery,
  WebhookDayNoticeKind,
  WebhookDeliveryView,
} from "./domain/value-objects/routine/webhookDelivery";
export {
  WEBHOOK_DEDUPE_KEY_MAX_CHARS,
  WEBHOOK_RETRY_AFTER_SEC,
  type WebhookInactiveReason,
} from "./domain/calculators/routine/webhookIntake";
// 用户消息落库、进模型之前隐藏粘进来的 webhook 地址（ADR-0305 §10，chatGate 入口）
export {
  redactWebhookAddressesInMessages,
  WEBHOOK_ADDRESS_PLACEHOLDER,
} from "./domain/calculators/routine/webhookAddressRedaction";
export {
  importRoutineWebhookKeyRing,
  issueRoutineWebhookToken,
  openRoutineWebhookPath,
  routineWebhookTokenHash,
  sha256Hex,
} from "./infrastructure/crypto/routineWebhookSeal";
export type { RoutineWebhookKeyRing } from "./infrastructure/crypto/routineWebhookSeal";
export type { CheckInterval } from "./domain/value-objects/routine/trigger";
export { listRoutinesOutput } from "./domain/tools/routineTools";
export type { ListedRoutine, ListRoutinesOutput } from "./domain/tools/routineTools";
// Routine 视图（SIGLA-2014，ADR-0242 §11）：Routine Run 的窄视图各段的取舍与截断。
export {
  approvalSourceClean,
  isolateRoutineLedgerIntents,
  recentRoutineOutputRuns,
  ROUTINE_CONTEXT_MESSAGE_PREFIX,
  ROUTINE_LEDGER_INTENT_WITHHELD_TEXT,
  ROUTINE_OUTPUT_ENDPOINT_WITHHELD_TEXT,
  ROUTINE_OUTPUT_WITHHELD_TEXT,
  ROUTINE_RECENT_RUNS_SCAN,
  routineContextText,
  routineLedgerText,
  routineMessageText,
  routineOutputWithheld,
  routineUserWords,
} from "./domain/calculators/routineView";
export type { RoutineRecentOutput } from "./domain/calculators/routineView";
// —— 端口（ADR-0327 规则一：由 apps/bot 实现并注入）——
export { RunRejectedError } from "./application/ports";
export type {
  ConnectorConditionReader,
  MarketConditionReader,
  RoutineHost,
} from "./application/ports";
// —— 存储：自有迁移集与仓储 ——
export { ROUTINES_MIGRATIONS } from "./infrastructure/sqlite/migrationSets";
export {
  createRoutinesRepositories,
  openRoutinesDatabase,
  type RoutinesDatabaseOptions,
  type RoutinesRepositories,
} from "./infrastructure/sqlite/routinesDatabase";
export type { ConditionStateRepository } from "./infrastructure/sqlite/repositories/ConditionStateRepository";
export type { RoutineRepository } from "./infrastructure/sqlite/repositories/RoutineRepository";
export type {
  WebhookDeliveryRecord,
  WebhookRepository,
} from "./infrastructure/sqlite/repositories/WebhookRepository";
// —— tool 包与提议 ——
export { insertRoutinesTools, ROUTINES_TOOL_PACK } from "./domain/tools/routinesToolPack";
export {
  becomesWebhook,
  PROPOSE_ROUTINE_DESCRIPTION,
  PROPOSE_ROUTINE_UPDATE_DESCRIPTION,
  ProposeRoutineInputSchema,
  ProposeRoutineIntentSchema,
  ProposeRoutineUpdateInputSchema,
  proposeRoutineInputError,
  routineCreatedResult,
  routineRejectedResult,
  RoutineUpdateIntentSchema,
  routineUpdatedResult,
  routineUpdateIntentOf,
  routineUpdateRejectedResult,
} from "./domain/tools/proposeRoutineTools";
export type {
  ProposeRoutineIntent,
  ProposeRoutineUpdateInput,
  RoutineUpdateIntent,
} from "./domain/tools/proposeRoutineTools";
export { RunHitsPayloadSchema } from "./domain/value-objects/routine/runHit";
export { webhookRunOutcomeOf } from "./domain/calculators/routine/webhookRunOutcome";
export type {
  WebhookRunLedger,
  WebhookRunApproval,
  WebhookRunOutcome,
  WebhookRunVerdict,
} from "./domain/calculators/routine/webhookRunOutcome";
export { ProposalTriggerSchema } from "./domain/value-objects/routine/trigger";
export { ConditionKindSchema, CoinSchema } from "./domain/value-objects/routine/condition";
export {
  RunDeliveryPayloadSchema,
  RunDeliverySchema,
} from "./domain/value-objects/routine/webhookDelivery";

// Routine 来源 Run 的载荷解码（SIG-234）：核心只透传命中 / 来件，组合根按 routines 的形状读回。
export { decodeHits } from "./infrastructure/wire/triggerWire";
export { decodeRunDelivery } from "./infrastructure/wire/deliveryWire";
export type { WebhookSignal } from "./domain/value-objects/routine/webhookSignal";
export {
  TEMPLATE_ROUTINE_TRIGGERS,
  type RoutineTemplateKey,
  type TemplateTrigger,
} from "./domain/value-objects/routine/templateTriggers";

// Worker 用到、原经 `/shell` 转出的（SIG-51：`/server` 不再整门转出 `/shell`，按需显式列）
export { type RunHit } from "./domain/value-objects/routine/runHit";
