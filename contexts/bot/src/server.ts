// @sigla/bot/server —— 本 context 的**服务端消费面**（SIGLA-1652；先例 `@sigla/prediction/server`，
// ADR-0083 D4）。消费方是 apps/bot Worker（所有者 DO）：repository 工厂 + 迁移集 + domain
// 类型 / zod / 模板 / 触发器公式。
//
// 出口纪律同其他 `/server` 门：禁 React 与 zustand（`arch-headless-purity`），门后 kernel 依赖走
// `@sigla/shared-kernel/server`。这里只是**再导出**。

// —— 所有者 DO 存储：端口、迁移、repository 工厂（SIGLA-1648 §1 / §4）——
export type { OwnerStorage, SqlCursor, SqlExecutor, SqlRow, SqlValue } from "@sigla/do-sqlite";
export { BOT_MIGRATIONS, OWNER_OUTBOX_MIGRATIONS } from "./infrastructure/sqlite/migrationSets";
export { createCoreRepositories } from "./infrastructure/sqlite/coreRepositories";
export type {
  CoreRepositories,
  CoreRepositoryOptions,
} from "./infrastructure/sqlite/coreRepositories";
export { uuidv7 } from "./infrastructure/sqlite/ids";
export { ProfileLimitError } from "./infrastructure/sqlite/repositories/ProfileRepository";
export type { CreateBotInput } from "./infrastructure/sqlite/repositories/BotRepository";
export type {
  FinishRunInput,
  RunRepository,
  RunUsageDelta,
  StartRunInput,
} from "./infrastructure/sqlite/repositories/RunRepository";
export { WS_TICKET_MAX_TTL_MS } from "./infrastructure/sqlite/repositories/WsTicketRepository";

// —— domain：实体 / VO / zod ——
export type { Owner } from "./domain/entities/owner";
export {
  BOT_INSTRUCTIONS_MAX_LENGTH,
  BOT_NAME_MAX_LENGTH,
  PROFILE_ENTRY_MAX_LENGTH,
  PROFILE_MAX_ENTRIES,
} from "./domain/entities/bot";
export type { Bot, ProfileEntry } from "./domain/entities/bot";
export {
  BOT_AVATAR_COLORS,
  BOT_AVATAR_SHAPES,
  DEFAULT_BOT_AVATAR,
  randomBotAvatar,
} from "./domain/value-objects/botAvatar";
export type { BotAvatar, BotAvatarColor, BotAvatarShape } from "./domain/value-objects/botAvatar";
// —— Channel（ADR-0306，SIGLA-2467）——
// —— Channel 流式与渲染（SIGLA-2469，ADR-0306 §9）——
export {
  renderTelegramMarkdown,
  splitTelegramText,
  type TelegramText,
} from "./domain/channel/telegramRender";
export { botThreadLink, siglaSiteOrigin, telegramReplyOf } from "./domain/channel/telegramReply";
// —— Channel 绑定回执与披露（SIGLA-2475，ADR-0306 §11）——
export { telegramLinkReceipt } from "./domain/channel/telegramLinkReceipt";
// —— Channel topic 生命周期与主聊天 bot 列表（SIGLA-2468，ADR-0306 §4）——
export {
  isTelegramDirectoryCommand,
  telegramBotDirectory,
  telegramTopicLink,
} from "./domain/channel/telegramDirectory";
export {
  describeTelegramUntrusted,
  TELEGRAM_VOICE_MAX_BYTES,
  TELEGRAM_VOICE_MAX_SECONDS,
  type TelegramAddress,
  type TelegramUntrustedFragment,
} from "./domain/channel/telegramInbound";
export {
  parseTelegramUpdate,
  type TelegramLinkCodec,
  type TelegramUpdate,
} from "./domain/channel/telegramUpdate";
// —— Telegram 审批（SIGLA-2471，ADR-0306 §7）——
export {
  telegramApprovalCallbackData,
  telegramApprovalCard,
  telegramApprovalClosesAt,
  telegramApprovalConclusion,
  telegramApprovalOpen,
  telegramApprovalTier,
  TELEGRAM_APPROVAL_WINDOW_MS,
  type ApprovalSurfacesOf,
  type TelegramApprovalTier,
} from "./domain/channel/telegramApproval";
export {
  CHANNEL_UPDATE_DEDUP_MS,
  ChannelRepository,
  type ChannelTurn,
  type ExternalChannel,
  type TelegramApprovalCardRecord,
} from "./infrastructure/sqlite/repositories/channel/ChannelRepository";
// Channel 语音转写（SIGLA-2474，ADR-0306 §10）：端口 + Workers AI 适配器。
export type {
  SpeechTranscriber,
  SpeechTranscription,
} from "./application/channel/speechTranscriber";
export {
  WORKERS_AI_SPEECH_MODEL,
  WorkersAiSpeechTranscriber,
  type WorkersAiSpeechRunner,
} from "./infrastructure/transcription/workersAiSpeechTranscriber";

export type { RoutineRunPayload, Run, RunToolCall } from "./domain/entities/run";
export * from "./domain/value-objects/enums";
export {
  BOT_CONFIG_KEYS,
  computerArtifactLimitsOf,
  computerBootTimeoutMsOf,
  computerIdleStandbyMsOf,
  computerMaxConcurrentOf,
  computerOwnerStorageWarnBytesOf,
  contextThresholdsOf,
  customEndpointsEnabledOf,
  DEFAULT_HL_REDLINE,
  DEFAULT_MAX_ACTIVE_ROUTINES,
  DEFAULT_PUSH_COOLDOWN_MIN,
  DEFAULT_PUSH_PER_DAY,
  DEFAULT_DAILY_ALLOWANCE_MICRO_USD,
  dailyAllowanceOverrideMicroUsdOf,
  starterAllowanceMicroUsdOf,
  HlRedlineConfigSchema,
  BudgetCircuitStateSchema,
  HostedConfigSchema,
  hlRedlineOf,
  hostedCircuitOf,
  hostedDailyBudgetUsdOf,
  computerCircuitOf,
  computerDailyBudgetUsdOf,
  DEFAULT_COMPUTER_DAILY_BUDGET_USD,
  DEFAULT_COMPUTER_ARTIFACTS_PER_RUN,
  DEFAULT_COMPUTER_ARTIFACT_MAX_MB,
  DEFAULT_COMPUTER_MAX_CONCURRENT,
  NIGHTLY_EVAL_BUDGET_USD,
  nightlyEvalBudgetUsdOf,
  providerBalanceAlertOf,
  maxActiveRoutinesOf,
  PausedSchema,
  pushQuotaOf,
  QuotaConfigSchema,
  resolveBotAccess,
  routineIsolationEnabledOf,
  routineSharePercentOf,
  toolSearchPerRunOf,
  webhookLimitsOf,
  channelLimitsOf,
} from "./domain/value-objects/botConfig";
export type {
  BotAccess,
  BudgetCircuitState,
  CircuitState,
  ComputerArtifactLimits,
  HlRedlineConfig,
  Paused,
  PushQuota,
  WebhookLimits,
  ChannelLimits,
} from "./domain/value-objects/botConfig";

// —— 推送投递判定（SIGLA-1663）：冷却 / 每日配额 / 收尾推送 / 所有者级系统通知 ——
export { PushService } from "./application/PushService";
// Routine 下单转人审推送的锁屏原因（SIGLA-1835）
export { routineApprovalPushReason } from "./domain/calculators/pushPolicy";
export type {
  OwnerNoticeKey,
  OwnerNoticeOutcome,
  PlainOwnerNoticeKey,
  PushQuotaView,
  PushServiceDeps,
  RoutineHitHeadline,
  RoutinePushOutcome,
  RoutinePushPorts,
  RoutinePushTarget,
  WebhookRunLedgerFacts,
} from "./application/PushService";
// —— 所有者状态与休眠（SIGLA-1664）：停用 / 恢复、休眠判定与唤醒、180 天硬删与预告 ——
export { OwnerLifecycleService } from "./application/OwnerLifecycleService";
export type {
  BotPushSubscriptionCounter,
  LifecycleTickOutcome,
  OwnerLifecyclePorts,
  OwnerLifecycleServiceDeps,
  ResumeResult,
} from "./application/OwnerLifecycleService";
// —— 会话撤销推送（SIGLA-1906，ADR-0310）：server → bot 命名入口的契约 ——

// —— 压缩的模型路由与记账（ADR-0242 §8，SIGLA-2008）：摘要请求、压缩记录 ——
export {
  COMPACTION_SLOT,
  CompactionSummaryService,
} from "./application/compaction/CompactionSummaryService";
export type {
  CompactionCallOutcome,
  CompactionCallReceipt,
  CompactionModelResolution,
  CompactionModels,
  CompactionSummaryResult,
  CompactionSummaryServiceDeps,
} from "./application/compaction/CompactionSummaryService";
export {
  COMPACTION_FAILURE_ALERT_THRESHOLD,
  CompactionOrchestrator,
} from "./application/compaction/CompactionOrchestrator";
export type {
  CompactionOrchestratorDeps,
  CompactionOutcome,
} from "./application/compaction/CompactionOrchestrator";
export { ConstraintLedgerSchema } from "./domain/entities/compaction";
export type {
  CompactionJob,
  CompactionModelCall,
  CompactionRecord,
  PreparedCompaction,
} from "./domain/entities/compaction";
export {
  compactionPreludeText,
  compactionTaintSources,
  groupSummarySegment,
} from "./domain/calculators/compaction/compactionPlan";
export type { NewCompactionRecord } from "./infrastructure/sqlite/repositories/long-thread/CompactionRepository";
export {
  allowanceUsedRatio,
  availableAllowanceUsd,
  dailyAllowanceBucket,
  deductAllowance,
  isAllowanceExhausted,
  microUsdToUsd,
  nextUtcMidnight,
  starterAllowanceBucket,
  starterAllowanceExpiresAt,
  utcDay,
} from "./domain/calculators/allowance/platformAllowance";
export type {
  AllowanceBucket,
  StarterGrantKind,
  StarterGrantReceipt,
} from "./domain/entities/allowance";
export { CredentialKekError, parseKek } from "@sigla/shared-kernel/server";
export {
  deriveWsTicketKey,
  openWsTicket,
  sealWsTicket,
} from "./infrastructure/crypto/wsTicketSeal";
export type { Kek, KekRing } from "@sigla/shared-kernel/server";
export { contextTaintSources } from "./domain/calculators/taint/contextTaint";
export {
  archivedSpanTaintSources,
  foldToolTaint,
  loadedMcpTaintSources,
  modelContextTaintSources,
  routineTaskTaintSources,
  routineViewTaintSources,
  summaryContextTaintSources,
  toolTaintSources,
  turnTaintSources,
  webTaintSources,
  writeIntentTaintSources,
} from "./domain/calculators/taint/taintLedger";
export type {
  ModelContextTaint,
  RoutineViewTaint,
  ToolTaintEvent,
} from "./domain/calculators/taint/taintLedger";
export {
  isAnnouncementWithoutAction,
  replyAnnouncesWithoutAction,
} from "./domain/calculators/run/announcementWithoutAction";
export { customEndpointTaintSource } from "./domain/value-objects/taintSource";
// 冷归档（SIGLA-2009，ADR-0242 §1）：切点判定 + 归档状态。
export { furthestArchiveCut, planArchiveCut } from "./domain/calculators/threadArchive";
// 线程回读索引（SIGLA-2019，ADR-0242 §12）：入索引的正文 / Run 标签抽取 + 映射与 FTS 的读写。
export { recallTextOf, runLabelsOf, toolInputsOf } from "./domain/calculators/recall/threadRecall";
export type { RecallSourceMessage, RunLabels } from "./domain/calculators/recall/threadRecall";
export type {
  ThreadIndexEntry,
  ThreadIndexHit,
  ThreadIndexQuery,
} from "./infrastructure/sqlite/repositories/long-thread/ThreadIndexRepository";
export type {
  ArchiveCutPlan,
  ArchiveCutRejection,
  ArchivePathRow,
} from "./domain/calculators/threadArchive";
export type {
  ArchivedMessage,
  ArchivedSpan,
  ArchiveFailureReason,
  ArchiveLocation,
  ArchiveStore,
  ThreadArchiveState,
} from "./domain/entities/threadArchive";
export type { ArchiveIndexRow } from "./infrastructure/sqlite/repositories/long-thread/ArchiveIndexRepository";
export { storedMessageOf } from "./infrastructure/sqlite/repositories/long-thread/ThinkTranscriptRepository";
export type {
  StoredTranscriptMessage,
  TranscriptRowMeta,
} from "./infrastructure/sqlite/repositories/long-thread/ThinkTranscriptRepository";
// 所有者 DO 存储硬上限（ADR-0328 §4）
export {
  DEFAULT_OWNER_STORAGE_HARD_CAP_MB,
  ownerStorageFull,
  ownerStorageHardCapBytesOf,
} from "./domain/calculators/ownerStorageCap";

export {
  BOT_TEMPLATES,
  MORNING_BRIEF_TEMPLATE,
  RISK_WATCH_TEMPLATE,
  TEMPLATE_VERSION,
  TRADE_REVIEW_TEMPLATE,
} from "./domain/templates/botTemplates";
export type { BotTemplate, TemplateCostEstimate } from "./domain/templates/botTemplates";

// —— 聊天 tracer bullet（SIGLA-1656）：harness 端口、Run 收尾归一、用量中间件、bot 增改与线上视图 ——
export { RunRejectedError } from "./application/AgentRuntime";
export type {
  AgentRuntime,
  RunInput,
  RunOutcome,
  ThreadMessage,
  ThreadView,
} from "./application/AgentRuntime";
export {
  BotAvatarSchema,
  CreateBotRequestSchema,
  RUN_LIST_MAX_LIMIT,
  toBotView,
  toRunView,
  UpdateBotRequestSchema,
} from "./application/botWire";
export type { CreateBotRequest, UpdateBotRequest } from "./application/botWire";
export { latestTextSegment, messagePreview } from "./domain/calculators/threadSummary";
export {
  completedRunStop,
  failureForModelError,
  settleRunStop,
} from "./domain/value-objects/runStop";
export type { RunReply, RunStop, SettledRunStatus } from "./domain/value-objects/runStop";
export {
  BOT_WS_CLOSE,
  CHAT_REJECT_REASONS,
  CHAT_REJECT_RESETS_AT_FIELD,
  CHAT_SESSION_TOKEN_FIELD,
  credentialRejectReason,
} from "./domain/value-objects/chatProtocol";
export type {
  BotView,
  ChatRejectReason,
  ModelAccessView,
  ModelUsageView,
  RunView,
} from "./domain/value-objects/chatProtocol";
export {
  CHAT_ATTACHMENTS_FIELD,
  describeAttachmentsForModel,
  isChatCoin,
  MAX_CHAT_ATTACHMENTS,
  MESSAGE_ATTACHMENTS_METADATA_KEY,
  parseChatAttachments,
} from "./domain/value-objects/chatAttachment";
export type { ChatAttachment } from "./domain/value-objects/chatAttachment";

// —— Tool 注册（ADR-0221 / ADR-0288 §2，SIGLA-1820 / 2386）：内置包 + Connector 清单，契约 + 事实表单一来源，装配期断言，
// 可用集由事实表推导 ——
export { CORE_CARD_KINDS, CORE_TOOL_PACK } from "./domain/tools/core/coreToolPack";
// 契约层在 `@sigla/agent-tooling`（ADR-0327 §3）；核心提供自己的事实扩展与访问器，装配选项由组合根拼（SIG-234）。
export {
  BOT_FACTS_EXTENSIONS,
  callTaintSource,
  policyDimensionsOf,
} from "./domain/tools/botToolFacts";
export type {} from "./domain/tools/botToolFacts";

// —— 压缩：摘要输入、prompt、校验、约束账本、降级格式（SIGLA-2007，ADR-0242 §3–§5）——
export {
  serializeSummarySegment,
  TAINTED_ASSISTANT_PLACEHOLDER,
  THIRD_PARTY_PLACEHOLDER,
} from "./domain/calculators/compaction/summaryInput";
export type {
  SummaryApproval,
  SummaryInput,
  SummarySegmentMessage,
  SummarySegmentPart,
  SummarySegmentRun,
  SummaryUserMessage,
  SummaryWriteRecord,
} from "./domain/calculators/compaction/summaryInput";
export {
  buildSummaryRequest,
  CONSTRAINT_SECTION_TITLE,
  renderCompactionSummary,
  SUMMARY_MAX_OUTPUT_TOKENS,
  SUMMARY_SECTION_CAPS,
  SUMMARY_SYSTEM_PROMPT,
} from "./domain/calculators/compaction/summaryPrompt";
export type { SummaryRequestMessage } from "./domain/calculators/compaction/summaryPrompt";
export { finalizeSummary } from "./domain/calculators/compaction/summaryFinalize";
export type {
  SummaryFinalizeResult,
  SummaryInvalidCode,
  SummaryLineRule,
} from "./domain/calculators/compaction/summaryFinalize";
export {
  applyConstraintChanges,
  CONSTRAINT_LEDGER_TOKEN_LIMIT,
  EMPTY_CONSTRAINT_LEDGER,
  renderConstraintLedger,
} from "./domain/calculators/compaction/constraintLedger";
export type {
  ConstraintChangeRejection,
  ConstraintChangeResult,
  ConstraintEntry,
  ConstraintLedger,
} from "./domain/calculators/compaction/constraintLedger";
export {
  DEGRADED_DEBT_SECTION_TITLE,
  DEGRADED_DEBT_TOKEN_BUDGET,
  degradedSummary,
} from "./domain/calculators/compaction/degradedSummary";
export type { DegradedSummary } from "./domain/calculators/compaction/degradedSummary";

// —— propose 类 tool + 画像（SIGLA-1658）：契约、用例服务、线上形状 ——
export {
  PROFILE_TOOL_NAMES,
  RETIRE_PROFILE_ENTRY_TOOL,
  SAVE_PROFILE_ENTRY_TOOL,
} from "./domain/value-objects/proposalProtocol";
export type {
  ProfileAutoWriteOutput,
  ProfileEntryView,
  ProfileSnapshot,
  ProfileToolName,
  ProfileWriteOutcome,
} from "./domain/value-objects/proposalProtocol";
// 对话里改 Routine（SIGLA-2018）：建卡时从库里读「改前」快照合成意图；`list_routines` 的出参
export { profileAutoWriteOutput, profileShortId } from "./domain/tools/core/proposeTools";
export type { ProfileWriteIntent } from "./domain/tools/core/proposeTools";
export {
  profileUsageOf,
  profileUsedPercent,
  withinProfileLimits,
} from "./domain/calculators/profileCapacity";
export { profileWriteDecision } from "./domain/calculators/profileWritePolicy";
export type { ProfileWriteDecision } from "./domain/calculators/profileWritePolicy";

// 不可训练内容（ADR-0299 §5，SIGLA-2397）：投影兜底占位
export { withholdNoTrainingContent } from "./domain/connectors/noTrainingProjection";
// `show_setting`（SIGLA-1934）：只读，结果只是一张「打开设置」卡。
export { ShowSettingInputSchema, showSettingOutput } from "./domain/tools/core/showSettingTool";
export {
  SETTINGS_TARGETS,
  SHOW_SETTING_TOOL,
} from "./domain/value-objects/settings/settingsTarget";
export type { SettingsTarget } from "./domain/value-objects/settings/settingsTarget";
export {
  RUN_THREAD_SEARCH_BUDGET,
  THREAD_SEARCH_DEFAULT_LIMIT,
  THREAD_SEARCH_MAX_LIMIT,
  THREAD_SEARCH_LIMIT_EXCEEDED_RESULT,
  THREAD_SEARCH_TOOL,
  ThreadSearchInputSchema,
  threadSearchError,
} from "./domain/tools/core/threadSearchTool";
export type { ThreadSearchInput } from "./domain/tools/core/threadSearchTool";
export { assembleThreadSearch, recallTextMatches } from "./domain/calculators/recall/threadSearch";
export type {
  ThreadSearchCandidate,
  ThreadSearchOutput,
  ThreadSearchSourceBot,
} from "./domain/calculators/recall/threadSearch";
export {
  historyWithSentDates,
  SENT_DATE_STAMP_PATTERN,
} from "./domain/calculators/recall/sentDates";
export {
  ProfileEntryRequestSchema,
  ProfileService,
  ProfileUndoRequestSchema,
} from "./application/ProfileService";
export type {
  ProfileEntryRequest,
  ProfilePromptEntry,
  ProfileUndoResult,
  ProfileWriteResult,
} from "./application/ProfileService";
export {
  DEFAULT_SEARCH_PER_DAY,
  FETCH_URL_MAX_CHARS,
  searchPerDayOf,
  WEB_SEARCH_ITEM_MAX_CHARS,
  WEB_SEARCH_MAX_RESULTS,
  webToolError,
} from "./domain/tools/core/webTools";
export { FetchAllowlist } from "./domain/value-objects/web/fetchAllowlist";
export { WebResearchService } from "./application/web/WebResearchService";
export type {
  WebResearchServiceDeps,
  WebSearchBackend,
  WebToolOutcome,
  WebToolRunContext,
} from "./application/web/WebResearchService";
export {
  createExaBackend,
  createTavilyBackend,
  WebSearchBackendError,
} from "./infrastructure/web-search/searchBackends";

// —— 用量与可观测（SIGLA-1665）：用量页按日 × bot 聚合、HL 两条红线判定 ——
export {
  resolveUsageWindow,
  rollupUsage,
  USAGE_DEFAULT_WINDOW_DAYS,
  USAGE_MAX_WINDOW_DAYS,
} from "./domain/calculators/usage/usageRollup";
export type {
  UsageBucket,
  UsageCompactionSample,
  UsageRollup,
  UsageRunSample,
  UsageTotals,
  UsageWindow,
  UsageWindowResult,
} from "./domain/calculators/usage/usageRollup";
export { buildUsageView } from "./application/usage/usageWire";
export type { UsageBucketView, UsageView } from "./application/usage/usageWire";
export { coloBudgetPerMin, evaluateHlRedlines } from "./domain/calculators/hl/hlRedline";
export type {
  ColoRateLimitSample,
  ColoWeightSample,
  HlRedlineBreach,
} from "./domain/calculators/hl/hlRedline";
export { sessionCan } from "./domain/value-objects/sessionCapabilities";
// 写管线的来源事实端口（`WriteOriginClaimsReader`，ADR-0320 §2）的 bot 实现：组合根注入 trade-execution 的写管线（SIG-87）。
export type { BotCapability, BotSessionClient } from "./domain/value-objects/sessionCapabilities";

// —— 审批（SIGLA-1831，ADR-0218 §3）：实体与状态机、用例服务、回执投影（给客户端的线程 / 给模型的历史）、线上形状 ——
// 状态机 / 结算端等 kind 无关部分在 `@sigla/approval-protocol`（ADR-0321），bot 只声明自己的种类
export { APPROVAL_STATUSES } from "@sigla/approval-protocol";
export type { ApprovalStatus } from "@sigla/approval-protocol";
export {
  APPROVAL_KINDS,
  approvalBotId,
  asApprovalKind,
  PERSISTENT_CHANGE_APPROVAL_TTL_MS,
} from "./domain/entities/approval";
export { persistentChangeApprovalKindSpec } from "./domain/entities/approvalKindSpecs";
export type {
  Approval,
  ApprovalAnswerer,
  ApprovalClient,
  ApprovalKind,
  ApprovalReasonCode,
} from "./domain/entities/approval";
export {
  attachApprovalReceipts,
  awaitingApprovalOutput,
  executedWithinPolicyOutput,
  historyWithApprovalReceipts,
  toApprovalView,
} from "./domain/calculators/approvalReceipts";
// 页面附件进模型投影（SIGLA-2013，ADR-0242 §9）：挂在各自的 user 消息后面，不进 system。
export { historyWithPageAttachments } from "./domain/calculators/pageAttachments";
// 回复引用（SIG-250，ADR-0365 §8）：发送时快照、注入模型上下文（untrusted 包装）、投影进 metadata。
export {
  describeReplyQuoteForModel,
  historyWithReplyQuotes,
  replyAuthorOf,
  replyExcerptOf,
} from "./domain/calculators/replyQuotes";
export { attachReactions, attachReplyRefs } from "./domain/calculators/threadAnnotations";
// 编辑 / 撤回（SIG-256，ADR-0365 §8）：覆写按 message id 落库，读出时投影。
export {
  attachThreadOverrides,
  historyWithThreadOverrides,
  isThreadOwnerMessage,
} from "./domain/calculators/threadOverrides";
export {
  editedAtOf,
  MESSAGE_EDIT_MAX_LENGTH,
  MESSAGE_EDIT_WINDOW_MS,
  MESSAGE_EDITED_AT_METADATA_KEY,
  MESSAGE_REMOVED_METADATA_KEY,
  messageEditOpen,
  removedReasonOf,
} from "./domain/value-objects/threadOverrides";
export type { MessageRemovedReason } from "./domain/value-objects/threadOverrides";
export type { ThreadOverrideRecord } from "./domain/entities/threadOverride";
export {
  BOT_QUICK_REACTIONS,
  CHAT_REPLY_TO_FIELD,
  MESSAGE_REACTIONS_METADATA_KEY,
  MESSAGE_REPLY_METADATA_KEY,
  normalizeReactionEmoji,
  REACTION_KIND_LIMIT,
  REACTION_MAX_LENGTH,
  reactionsOf,
  REPLY_EXCERPT_MAX_CHARS,
  replyRefOf,
} from "./domain/value-objects/threadAnnotations";
export type {
  BotQuickReaction,
  MessageReactionMetadata,
  ReplyAuthorKind,
  ReplyRefMetadata,
} from "./domain/value-objects/threadAnnotations";
export type { ThreadReplyRecord } from "./domain/entities/threadReply";
// 审批台账块（SIGLA-2011，ADR-0242 不变量 9–11）：压缩记录上的快照，紧跟摘要前置给主模型。
export { approvalLedgerText, EMPTY_APPROVAL_LEDGER } from "./domain/calculators/approvalLedger";
export type { ApprovalLedger } from "./domain/calculators/approvalLedger";
export { APPROVAL_NOT_PENDING } from "./domain/value-objects/approvalProtocol";
export type {
  ApprovalView,
  AwaitingApprovalOutput,
  ExecutedWithinPolicyOutput,
} from "./domain/value-objects/approvalProtocol";
// 线程增量同步（SIGLA-1896，ADR-0229 §2–§4）：推送判定、Run 摘要投影、`loadOlder` 入参与线上契约。
export { planThreadDelta, planThreadSync } from "./domain/calculators/threadSync";
export type { ChangedSince, ThreadHead, ThreadPushPlan } from "./domain/calculators/threadSync";
export { attachMessageTimes, attachRunSummaries } from "./domain/calculators/run/runSummaries";
export {
  EditArgsSchema,
  LoadOlderArgsSchema,
  ReactArgsSchema,
  RemoveArgsSchema,
} from "./application/thread/threadSyncWire";
export type {
  EditArgs,
  LoadOlderArgs,
  ReactArgs,
  RemoveArgs,
} from "./application/thread/threadSyncWire";
export {
  EDIT_ERRORS,
  EDIT_METHOD,
  LOAD_OLDER_METHOD,
  parseThreadCursor,
  REACT_ERRORS,
  REACT_METHOD,
  REMOVE_ERRORS,
  REMOVE_METHOD,
  THREAD_DELTA_FRAME,
  THREAD_PAGE_SIZE,
  THREAD_SINCE_PARAM,
  THREAD_SYNC_FRAME,
} from "./domain/value-objects/threadSyncProtocol";
export type {
  EditError,
  LoadOlderError,
  LoadOlderResult,
  MessageInput,
  ReactError,
  RemoveError,
  ThreadDeltaFrame,
  ThreadSyncFrame,
} from "./domain/value-objects/threadSyncProtocol";
export { ApprovalService } from "./application/approval/ApprovalService";
export type {
  AnswerApprovalResult,
  ApprovalDeadlines,
  ApprovalExecutor,
  ApprovalRequest,
  ApprovalRecoverer,
  ApprovalServiceDeps,
} from "./application/approval/ApprovalService";
export type { AuditStage } from "./domain/entities/auditEvent";
// Skill 库（ADR-0307）已搬进 `@sigla/skills`（SIG-142）。
export { channelTaintSource } from "./domain/value-objects/taintSource";

// —— Analytics Engine 查询串（SIG-172）：壳只读 binding、发请求、解析行 ——
export {
  dailyBudgetSpendQuery,
  desktopIncidentQuery,
  redlineQueries,
} from "./infrastructure/metrics/analyticsQueries";

// —— 平台额度（ADR-0327 §1：留核心；实现 model-access 的 `HostedAllowancePort`）——
export { PlatformAllowanceService } from "./application/allowance/PlatformAllowanceService";
export type {
  AllowancePreflight,
  AllowancePurpose,
  ComputerUsageLedger,
  HostedAdmissionFacts,
  HostedEntitlementFacts,
  ModelAccessSwitchResult,
  ModelAdmissionRules,
  PlatformAllowanceServiceDeps,
  RoutineAllowanceAccess,
  PlatformRejection,
  StarterAllowanceGrantor,
} from "./application/allowance/PlatformAllowanceService";
export { dailyAllowanceMicroUsdFor } from "./domain/calculators/allowance/dailyAllowance";
// 线程卡片：核心自己的 kind 登记与不出卡的 tool（组合根与两壳拼成整张登记，SIG-234）
export {
  CORE_CARDLESS_TOOLS,
  CORE_THREAD_CARD_KINDS,
  type CoreThreadCard,
} from "./domain/calculators/threadModel";
