// `@sigla/strategy/server`：apps/strategy 与 apps/bot 的 strategy tool（经 `StrategyRpc` 契约，ADR-0231）消费的门。
// 无 React / 无 zustand；kernel 依赖只走 `@sigla/shared-kernel/server`。

// —— 用例与端口 ——
export {
  botStrategies,
  runBacktestWithConfig,
  runScriptBacktest,
  saveScriptVersion,
  strategyList,
  strategyOverview,
  strategyOverviews,
} from "./application/authoring";
export {
  deploymentPerformanceView,
  strategyDetail,
  strategyRuns,
} from "./application/deployment/performance";
export type {
  ActiveRun,
  DeploymentRun,
  RunPerformance,
  StrategyDetail,
  StrategyListSummary,
  StrategyRuns,
} from "./application/deployment/performance";
export type {
  DailyPnl,
  DeploymentPerformance,
  DeploymentStats,
  ModeRun,
  PnlBucket,
  RunCurvePoint,
  RunTotals,
} from "./domain/calculators/deploymentPerformance";
export type {
  BotStrategy,
  DeploymentSummary,
  StrategyList,
  StrategyListFilter,
  StrategyListItem,
  SaveScriptVersionResult,
  ScriptBacktestResult,
  StrategyOverview,
  StrategyOverviewItem,
  StrategyOverviewResult,
} from "./application/authoring";
export {
  checkScriptDeployment,
  checkScriptLiveDeployment,
  deploymentPreview,
  startScriptDeployment,
  startScriptLiveDeployment,
} from "./application/authoringDeployments";
export type {
  LiveStartApproval,
  CheckScriptDeploymentResult,
  CheckScriptLiveDeploymentResult,
  DeploymentPreview,
  DeploymentPreviewResult,
  StartScriptDeploymentResult,
} from "./application/authoringDeployments";
// 观察点库（SIG-202）
export {
  getCustomObservation,
  CustomObservationRequestSchema,
  listCustomObservations,
  saveCustomObservation,
  SaveCustomObservationRequestSchema,
  updateStrategyObservations,
  updateStrategyObservationsFromApp,
  UpdateObservationsBodySchema,
  UpdateStrategyObservationsRequestSchema,
} from "./application/observations/observationLibrary";
export type {
  CustomObservationDeployment,
  CustomObservationDetail,
  CustomObservationListItem,
  CustomObservationRequest,
  CustomObservationResult,
  CustomObservationUse,
  SaveCustomObservationRequest,
  SaveCustomObservationResult,
  UpdateObservationsBody,
  UpdateStrategyObservationsRequest,
  UpdateStrategyObservationsResult,
} from "./application/observations/observationLibrary";
export { locateObservationErrors } from "./application/observations/observationErrors";
export { parseRpcRequest, parseWireRequest } from "./application/strategyRpc";
export type {
  InvalidStrategyRequest,
  PaperDeploymentRequest,
  StrategyOverviewRequest,
  StrategyRpcPort,
  SwitchPaperDeploymentRequest,
} from "./application/strategyRpc";
export {
  backtestDetails,
  createBacktestRunner,
  DAILY_BACKTEST_QUOTA,
  listBacktests,
} from "./application/backtests";
export type {
  BacktestDeps,
  BacktestDetailsResult,
  BacktestListResult,
  BacktestQuota,
  RunBacktestResult,
} from "./application/backtests";
export {
  createDeploymentRunner,
  deploymentEquity,
  deploymentEvents,
  deploymentView,
  listDeployments,
  nextDeploymentWake,
} from "./application/deployments";
export type {
  AdvanceFailure,
  DeploymentActionResult,
  DeploymentDeps,
  DeploymentListItem,
  DeploymentRunner,
  DeploymentView,
  SequencedDeploymentEvent,
  ResumeDormantResult,
  ResumeResult,
  RewarmResult,
  StartDeploymentResult,
  StopDeploymentResult,
  SwitchVersionResult,
} from "./application/deployments";
export type {
  ArchiveEntry,
  ArchiveReadOptions,
  ArchiveSlice,
  BacktestDetailsStore,
  DeploymentChange,
  DeploymentNotifier,
  DeploymentReporter,
  DeploymentRepository,
  ExecutableVersion,
  MarketArchive,
  OwnerLastSeen,
  RecentMinutesPort,
  UserLastSeenReader,
  SandboxBacktestInput,
  SandboxBacktestRequest,
  SandboxBundle,
  SandboxStepInput,
  SandboxStepRequest,
  SandboxStepResult,
  SandboxWarmupInput,
  SandboxWarmupRequest,
  ScriptSandbox,
  StrategyRepository,
} from "./application/ports";
export { drainCollection, scheduleCollection } from "./application/archive/collector";
export { AssetCtxCollector } from "./application/archive/assetCtxCollector";
export type { CollectorDeps, DrainResult } from "./application/archive/collector";
export { scheduleArchiveEnrichment } from "./application/archive/enrichArchive";
export { intrabarWatching, runIntrabarCheck } from "./application/archive/intrabar";
export { serveRecentMinutes, type MinuteFeedEntry } from "./application/archive/recentMinutes";
export {
  captureMinuteStream,
  minuteArchiveCoverage,
  nextMinuteCaptureAt,
  runMinuteCollection,
  settledMinute,
  type MinuteArchiveBuffer,
} from "./application/archive/minuteCollector";
export type { IntrabarDeps, IntrabarTickResult } from "./application/archive/intrabar";
export type {
  ArchiveCoverageReader,
  ArchiveEvent,
  CollectorStateRepository,
  DeployedCoinsPort,
  DeployedCoinsRegistry,
  DeploymentReport,
  HlMarketDataPort,
  IntrabarCheckRequest,
  IntrabarCheckResult,
  IntrabarOwnerPort,
  IntrabarStateRepository,
} from "./application/archive/ports";
export { collectionHealth } from "./application/archive/health";
export { runPredictedFundingTick } from "./application/archive/predictedFunding";
export type { PredictedFundingBuffer } from "./application/archive/predictedFunding";
export {
  collectionLag,
  DEFAULT_ALERT_CONFIG,
  evaluateStrategyAlerts,
} from "./domain/monitoring/alerts";
export type {
  CollectionHealth,
  StrategyAlert,
  StrategyAlertConfig,
  StrategyAlertInput,
} from "./domain/monitoring/alerts";
export { nextMinuteCheckAt } from "./domain/archive/intrabarWatch";
export { streamSteady } from "./domain/archive/streamCandles";
export {
  checkBudget,
  infoRequestWeight,
  LIVE_STOP_WEIGHT_RESERVE,
  weightShares,
  WEIGHT_WINDOW_MS,
} from "./domain/archive/throttle";
export type { BudgetDecision, WeightShares } from "./domain/archive/throttle";
export type { IntrabarWatch } from "./domain/archive/intrabarWatch";
export { findBacktestableRange } from "./application/archive/ranges";
export { quotaUsage } from "./application/quota";
export type { QuotaUsage } from "./application/quota";
export {
  AnyBacktestRequestSchema,
  BacktestListQuerySchema,
  BotIdSchema,
  DeploymentEventsQuerySchema,
  DeploymentListQuerySchema,
  CreateScriptRequestSchema,
  LookbackSchema,
  RenameScriptRequestSchema,
  RunBacktestRequestSchema,
  RunConfigRequestSchema,
  SaveScriptVersionRequestSchema,
  SaveVersionRequestSchema,
  ScriptBacktestRequestSchema,
  ScriptDeploymentRequestSchema,
  MuteDeploymentRequestSchema,
  ResumeDeploymentRequestSchema,
  StartDeploymentRequestSchema,
  StopDeploymentRequestSchema,
  StrategyListQuerySchema,
  SwitchDeploymentVersionRequestSchema,
} from "./application/requests";
export type {
  BacktestListQuery,
  CursorPage,
  DeploymentEventsQuery,
  DeploymentListQuery,
  CreateScriptRequest,
  RunBacktestRequest,
  SaveScriptVersionRequest,
  SaveVersionRequest,
  ScriptBacktestRequest,
  ScriptDeploymentRequest,
  MuteDeploymentRequest,
  ResumeDeploymentRequest,
  StopDeploymentRequest,
  StartDeploymentRequest,
  StrategyListQuery,
  SwitchDeploymentVersionRequest,
} from "./application/requests";
export {
  createRunConfig,
  createScript,
  saveVersion,
  scriptDetail,
  updateRunConfig,
} from "./application/strategyScripts";
export type {
  DeleteScriptResult,
  SaveVersionResult,
  ScriptDetail,
  ScriptNotFound,
  UseCaseDeps,
} from "./application/strategyScripts";

// —— 领域（Published Language）——
export type {
  BacktestDetails,
  BacktestRecord,
  BacktestReport,
  Provenance,
  StoredRunConfig,
  StrategyBot,
  StrategyScript,
  StrategyVersion,
  StrategyVersionSummary,
  VersionOrigin,
} from "./domain/entities/strategy";
export { runBacktest as runBacktestEngine } from "./domain/engine/backtest";
export { stepEngine, warmupEngine } from "./domain/engine/session";
export type { EngineSnapshot, StepOutcome, WarmupOutcome } from "./domain/engine/session";
export type {
  Deployment,
  DeploymentAccount,
  DeploymentEvent,
  DeploymentStatus,
  DeploymentMode,
  PauseReason,
  StopReason,
} from "./domain/entities/deployment";
export { MAX_ACTIVE_DEPLOYMENTS } from "./domain/deployment/lifecycle";
export { strategyPushIntent } from "./domain/deployment/notices";
export type { DeploymentNotice, DeploymentNoticeKind } from "./domain/deployment/notices";
export type { BacktestSummary, EquityPoint } from "./domain/calculators/backtestSummary";
export type { OpenPositionSnapshot } from "./domain/ledger/records";
export { EQUITY_SAMPLE_POINTS } from "./domain/calculators/equitySample";
export { STRATEGY_GUIDE } from "./domain/guide/strategyGuide";
export type { StrategyGuide } from "./domain/guide/strategyGuide";
export type {
  PinnedCustomObservation,
  StructuredStrategyDefinition,
  StructuredStrategyIssue,
} from "./domain/structured/definition";
export type { CustomObservationErrorLocation } from "./domain/structured/customObservationSource";
export type {
  BacktestError,
  BacktestErrorCode,
  BacktestInput,
  BacktestOutcome,
  BacktestResult,
} from "./domain/engine/backtest";
export { bindCompiledScript, locateCompiledError } from "./domain/script/compiledScript";
export { SCRIPT_BUILTINS } from "./domain/script/globals";
export { DSL_GLOBALS } from "./domain/signal/dsl";
export type { ParamDeclaration } from "./domain/signal/dsl";
export type { ScriptIssue, SourceLocation } from "./domain/signal/scriptError";
export { listOfficialTemplates, OFFICIAL_TEMPLATES } from "./domain/templates/officialTemplates";
export type {
  OfficialTemplate,
  OfficialTemplateListing,
} from "./domain/templates/officialTemplates";
export { RunConfigSchema } from "./domain/value-objects/runConfig";
export type { RunConfig } from "./domain/value-objects/runConfig";
export { DSL_VERSION, ENGINE_VERSION } from "./domain/value-objects/versions";
export type { EngineChange } from "./domain/value-objects/versions";
export { MAX_SCRIPT_BYTES } from "./domain/value-objects/scriptLimits";
export { TIMEFRAMES } from "./domain/value-objects/timeframe";
export type { ArchivedTimeframe, Timeframe } from "./domain/value-objects/timeframe";
export type { BacktestableRange, TimeRange } from "./domain/archive/coverage";

// —— 基础设施（DO 存储 / 行情归档 / HL 行情读）——
export { createArchiveWriter } from "./infrastructure/archive/archiveWriter";
export { createAssetCtxArchiveWriter } from "./infrastructure/archive/assetCtxChunks";
export { createMinuteArchive, minuteHourChunk } from "./infrastructure/archive/minuteArchive";
export { createBacktestDetailsStore } from "./infrastructure/backtests/backtestDetailsStore";
export {
  createArchiveCoverageReader,
  createChunkedArchive,
} from "./infrastructure/archive/chunkedArchive";
export type { ChunkBucket, ChunkSource } from "./infrastructure/archive/chunkFormat";
export { createHlMarketData } from "./infrastructure/hyperliquid/hlMarketData";
export { HlCandleStream } from "./infrastructure/hyperliquid/hlCandleStream";
export {
  HlAssetCtxStream,
  type SubscribeAssetCtx,
} from "./infrastructure/hyperliquid/hlAssetCtxStream";
export type { CandleChannels, StreamProblem } from "./infrastructure/hyperliquid/hlCandleStream";
export { ARCHIVE_COLLECTOR_SCHEMA_MIGRATIONS } from "./infrastructure/sqlite/collectorMigrations";
export { createSqliteCollectorRepository } from "./infrastructure/sqlite/collectorRepository";
export { createSqliteAssetCtxRepository } from "./infrastructure/sqlite/assetCtxRepository";
export { assetCtxMinuteStart } from "./domain/archive/assetCtx";
export { MARKET_MINUTE_BUFFER_MS } from "./domain/archive/marketMinutes";
export type { MarketMinuteRow, MarketMinuteSource } from "./domain/archive/marketMinutes";
export type { RecentMarketMinutes } from "./application/ports";
export { createSqliteDeploymentRepository } from "./infrastructure/sqlite/deploymentRepository";
export { createSqliteDeployedCoinsRegistry } from "./infrastructure/sqlite/deployedCoinsRegistry";
export { createSqliteIntrabarRepository } from "./infrastructure/sqlite/intrabarRepository";
export { createSqliteMinuteArchive } from "./infrastructure/sqlite/minuteArchiveRepository";
export { createSqlitePredictedFundingBuffer } from "./infrastructure/sqlite/predictedFundingBuffer";
export { migrateStrategySchema } from "./infrastructure/sqlite/migrate";
export { STRATEGY_SCHEMA_MIGRATIONS } from "./infrastructure/sqlite/migrations";
export type { SchemaMigration } from "./infrastructure/sqlite/migrations";
export type { SqlExecutor, StrategyStorage } from "./infrastructure/sqlite/sqlStorage";
export { createSqliteOwnerIdentity } from "./infrastructure/sqlite/ownerIdentity";
export type { OwnerIdentityStore } from "./infrastructure/sqlite/ownerIdentity";
export { createSqliteSandboxWorkerLedger } from "./infrastructure/sqlite/sandboxWorkerLedger";
export type { SandboxWorkerLedger } from "./infrastructure/sqlite/sandboxWorkerLedger";
export { createSqliteStrategyRepository } from "./infrastructure/sqlite/strategyRepository";

export {
  LiveAccountReadBusyError,
  StrategyRpcAccountReadBusyError,
} from "./application/deployment/live/liveTrading";
export { createLivePreflightAccountCache } from "./application/deployment/live/livePreflight";
export type {
  LiveTradingGateway,
  LiveAccountReadBusy,
  LiveReadiness,
  LiveReadinessReport,
  LiveWriteRequest,
  LiveWriteOutcome,
  LiveAccountPosition,
  LiveAccountReader,
  LiveAccountState,
  LiveOrderStatus,
  LiveDelegationBlocked,
  LiveDeploymentDeps,
  LiveKillSwitchPauseResult,
  LivePhoneOnly,
  StrategySessionClient,
} from "./application/deployment/live/liveTrading";
export type {
  LiveDriftChoice,
  LiveOutcomeUnknown,
  LivePositionDrift,
  LiveStopPosition,
  LiveStopResult,
} from "./application/deployment/live/liveLifecycle";
export type {
  StartLiveDeploymentResult,
  LiveStartReason,
  LiveStartWarning,
} from "./application/deployment/startLive";
// 开实盘流程的检查步（SIGLA-2053）
export { liveStartReport } from "./application/deployment/live/liveStartReport";
export type {
  LiveStartCheck,
  LiveStartCheckCode,
  LiveStartReport,
  LiveStartReportResult,
} from "./application/deployment/live/liveStartReport";
export {
  StartLiveDeploymentRequestSchema,
  CreateDeploymentRequestSchema,
  LiveWriteRequestSchema,
  LiveReadinessReportSchema,
  LiveStartChecksQuerySchema,
} from "./application/requests";
export type { LiveStartChecksQuery, StartLiveDeploymentRequest } from "./application/requests";

export { availableLiveUsdc } from "./domain/calculators/liveAccount";

export { LiveLedger, emptyLiveLedger } from "./domain/live/ledger";
export type { LiveLedgerSnapshot, LiveOrder } from "./domain/live/ledger";
export { ensureLiveExitOrders } from "./domain/live/exits";
export { planLiveWrites, keyLiveActions } from "./domain/live/planner";
// 实盘写的 cloid（SIGLA-2041）：strategy 与 Bot 写管线共用这一份派生
export { BREAKOUT_UNAVAILABLE, liveCloidOf, liveWriteKeyOf } from "./domain/live/write";
export { DELEGATION_ROTATING_DENIAL } from "./domain/live/faults";
export type { LiveCloidLeg } from "./domain/live/write";
export type { LivePlannedWrite, LivePlannedAction, LivePlanContext } from "./domain/live/planner";

// —— Analytics Engine 查询串（SIG-172）：壳只读 binding、发请求、解析行 ——
export { alertQueries } from "./infrastructure/metrics/analyticsQueries";

// —— agent 的 strategy tool（SIG-145，ADR-0327 §1）：tool 包、用例与出参 zod；`apps/bot` 在组合根注册，核心不依赖本包 ——
export { STRATEGY_CARD_KINDS, STRATEGY_TOOL_PACK } from "./application/tools/strategyToolPack";
export { StrategyToolService } from "./application/tools/StrategyToolService";
export type {
  StrategyDeploymentExecutionContext,
  StrategyToolContext,
  StrategyToolOutcome,
  StrategyToolServiceDeps,
} from "./application/tools/StrategyToolService";
export type {
  DeploymentChangeExecuted,
  DeploymentChangePrepared,
} from "./application/tools/strategyDeployments";
export { strategyCallerOf } from "./application/tools/strategyCaller";
export type { StrategyCallerBot } from "./application/tools/strategyCaller";
export { strategyToolError } from "./application/tools/strategyTools";
export type { StrategyToolErrorCode } from "./application/tools/strategyTools";
