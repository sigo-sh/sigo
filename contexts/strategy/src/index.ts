// `@sigla/strategy` 的 `.` 门（两壳消费，纯 headless）：strategy Worker HTTP 面的 hooks、壳注入的 runtime 端口，以及响应体的
// 类型（SIGLA-1978）。服务端用例、DO 存储、引擎在 `@sigla/strategy/server`。

// —— hooks 与壳注入（SIGLA-1978）——
export { strategyRuntimeSlot, useStrategyRuntime } from "./headless/providers/strategyRuntimeSlot";
export {
  useBotStrategies,
  useCreateRunConfig,
  useCreateStrategy,
  useDeleteStrategy,
  useRenameStrategy,
  useRunConfig,
  useSaveStrategyVersion,
  useStrategies,
  useStrategy,
  useStrategyTemplates,
  useStrategyVersion,
  useUpdateRunConfig,
} from "./headless/hooks/useStrategies";
export {
  useBacktest,
  useBacktestableRange,
  useBacktestDetails,
  useBacktestHistory,
  useRunBacktest,
  useStrategyQuota,
} from "./headless/hooks/useBacktests";
export {
  useDeployment,
  useDeploymentEquity,
  useDeploymentEvents,
  useDeploymentPerformance,
  useDeployments,
  useLiveStartChecks,
  useMuteDeployment,
  usePauseDeployment,
  useResumeDeployment,
  useResumeDormantDeployments,
  useStartDeployment,
  useStartLiveDeployment,
  useStopDeployment,
  useSwitchDeploymentVersion,
  useActiveLiveDeployments,
  useLiveDeploymentOn,
} from "./headless/hooks/useDeployments";
// 删 Bot 时的策略（SIGLA-2190）：在跑部署的投影与计数归 application，按需拉与一起停止归 hook
export { useBotDeployments } from "./headless/hooks/useBotDeployments";
export type {
  BotRunningDeployment,
  BotRunningDeployments,
  RunningDeploymentCounts,
} from "./application/authoring";
// 观察点库（SIG-202）：库列表 / 详情 / 「Update」
export {
  useCustomObservation,
  useCustomObservations,
  useUpdateStrategyObservations,
} from "./headless/hooks/useObservations";
// 规则编辑器（SIG-210 / SIG-212）：草稿 reducer + 保存即新版本，两壳共用；投影 / reducer / 目录等纯函数经 `/shell`
export { useRuleEditor } from "./headless/hooks/useRuleEditor";
export type { RuleEditor, RuleSaveOutcome } from "./headless/hooks/useRuleEditor";
export type {
  ActionKind,
  ActionEdit,
  EntryExitActionKind,
  EntryType,
  ExitManagementActionKind,
  LevelKind,
  SizeKind,
  TakeProfitMode,
} from "./application/views/rule-editor/actionEdits";
export type { ActionField, ActionNumberField } from "./application/views/rule-editor/actionFields";
export type {
  Comparison,
  ConditionEdit,
  ConditionPath,
  ConditionRight,
  NewCondition,
} from "./application/views/rule-editor/conditionEdits";
export type { RuleDraft, RuleGroup } from "./application/views/rule-editor/draft";
export type {
  RuleDraftDefinition,
  RuleIssue,
  RuleIssueTarget,
} from "./application/views/rule-editor/issues";
export type {
  BuiltinSettings,
  ObservationChoice,
} from "./application/views/rule-editor/observationChoice";
export type {
  RuleEditorAction,
  RuleEditorState,
  RuleEditorStateOptions,
} from "./application/views/rule-editor/reducer";
export type { RuleEdit } from "./application/views/rule-editor/ruleEdits";
export type { ObservationScope, ValueEdit } from "./application/views/rule-editor/valueEdits";
export type { StrategyRules } from "./application/views/rule-editor/view";
export type {
  ActionView,
  ConditionNode,
  ExitView,
  LevelView,
  NumberField,
  ObservationOperand,
  ObservationSummary,
  ParameterView,
  RuleEditorView,
  RuleGroupView,
  RuleItemView,
  RuleView,
  SizeView,
  TakeProfitTierView,
  TakeProfitView,
} from "./application/views/rule-editor/view.types";
export type {
  BuiltinNumberSetting,
  BuiltinObservationCategory,
  BuiltinObservationEntry,
  BuiltinObservationId,
  BuiltinObservationSelectors,
  CandleField,
  CandleInterval,
  ObservationNumberKey,
} from "./domain/structured/observationCatalog";
export type {
  OwnerCredentialRead,
  RejectedSessionOutcome,
  StrategyOwnerSession,
  StrategyRuntime,
} from "./infrastructure/client/strategyRuntime";
export type { ScriptFailure } from "./infrastructure/client/strategyApiError";
export type {
  BacktestListInput,
  BacktestRun,
  CreateStrategyInput,
  DeploymentEventsInput,
  DeploymentListInput,
  RunBacktestInput,
  SaveVersionInput,
  StartDeploymentInput,
  ObservationUpdateRun,
  StartLiveDeploymentInput,
} from "./infrastructure/client/strategyApi";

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
export type { BacktestError, BacktestResult } from "./domain/engine/backtest";
export type {
  BacktestSummary,
  EquityPoint,
  TradeStats,
} from "./domain/calculators/backtestSummary";
export type {
  BacktestSampleComparison,
  BacktestSampleMetrics,
} from "./domain/calculators/backtestSampleComparison";
export type { ClosedTrade, Fill, SkippedOrder } from "./domain/ledger/records";
export type { ParamDeclaration } from "./domain/signal/dsl";
export type { ScriptIssue, SourceLocation } from "./domain/signal/scriptError";
export type {
  PinnedCustomObservation,
  StructuredAction,
  StructuredCondition,
  StructuredExitManagementAction,
  StructuredObservation,
  StructuredParameter,
  StructuredStrategyDefinition,
  StructuredStrategyIssue,
} from "./domain/structured/definition";
// 观察点库（SIG-202）：库列表 / 详情 / 「被谁用」/「更新到新版」的结果
export type { CustomObservation } from "./domain/entities/customObservation";
export type {
  CustomObservationDeployment,
  CustomObservationDetail,
  CustomObservationListItem,
  CustomObservationUse,
  ObservationUpdate,
} from "./application/observations/observationLibrary";
export type { RunConfig, RunConfigInput } from "./domain/value-objects/runConfig";
export type { TimeRange } from "./domain/archive/coverage";
export type { LookbackUnit } from "./domain/value-objects/lookback";
// 表单取值与即时校验、列表筛选、部署页 / 回测页 / 代码页的数字与投影是纯函数，经 `@sigla/strategy/shell`（ADR-0341）
export type { StrategyErrorInfo } from "./infrastructure/client/strategyErrorInfo";
export type { LiveStartInputCheck, RunConfigOptions } from "./application/views/runConfigForm";
export type {
  BotFilterOption,
  StrategyListFilterView,
} from "./application/views/strategyListFilter";
export type { SignedPosition } from "./application/views/deploymentFigures";
export type { BotFilter, RunFilter } from "./domain/calculators/strategyListFilters";
export type { DriftPosition } from "./domain/calculators/deploymentStanding";
export type {
  DailyPnlSummary,
  DeploymentStanding,
  DeploymentStandingInput,
  ResumeGate,
} from "./domain/calculators/deploymentStanding";
export type {
  LiveDriftChoice,
  LiveStopPosition,
} from "./application/deployment/live/liveLifecycle";
export type { DiffBlock, DiffLine, SourceDiff } from "./domain/calculators/sourceDiff";
export type { StrategySummary, StrategySummaryRun } from "./application/deployment/strategySummary";
export type { ScriptLine } from "./domain/calculators/scriptLines";
export type { Timeframe } from "./domain/value-objects/timeframe";
export type {
  Deployment,
  DeploymentAccount,
  DeploymentEvent,
  DeploymentStatus,
  DeploymentMode,
  PauseReason,
  StopReason,
} from "./domain/entities/deployment";

// —— strategy Worker HTTP 面的响应体（SIGLA-1976，端点见 apps/strategy README「HTTP 面」）——
export type { CursorPage } from "./application/requests";
export type { ScriptDetail } from "./application/strategyScripts";
export type {
  BotStrategy,
  DeploymentSummary,
  StrategyList,
  StrategyListFilter,
  StrategyListItem,
  StrategyOverviewItem,
} from "./application/authoring";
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
export type { FillSettlement } from "./domain/calculators/liveFeeSettlement";
export type { ActiveLiveDeployment } from "./domain/calculators/activeLiveDeployments";
export type { RunScope, RunTally } from "./domain/calculators/runTally";
export type {
  DeploymentListItem,
  DeploymentView,
  SequencedDeploymentEvent,
} from "./application/deployments";
export type { BacktestQuota } from "./application/backtests";
export type { QuotaUsage } from "./application/quota";
// 开实盘流程（SIGLA-2053）：检查步的清单与数字、设置步改初始资金时的即时校验
export type {
  LiveStartCheck,
  LiveStartCheckCode,
  LiveStartReport,
} from "./application/deployment/live/liveStartReport";
export type { LiveStartReason, LiveStartSource } from "./application/deployment/startLive";
export type { LiveCapitalLimits } from "./domain/calculators/liveStartInputs";
export type { ResumeDormantResult, RewarmResult } from "./application/deployment/lifecycle";
export type { OfficialTemplateListing } from "./domain/templates/officialTemplates";
export type { MarketObservationCoverage } from "./domain/archive/marketMinutes";
export type { MarketCoverageLine } from "./domain/calculators/observations/marketCoverage";
export type { BacktestableRange } from "./domain/archive/coverage";
