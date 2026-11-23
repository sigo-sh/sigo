import { describe, expect, it } from "vitest";
import type { z } from "zod";

import type { DeepReadonly } from "@sigla/contract-kit";

import type {
  BotStrategy,
  DeploymentSummary,
  SaveScriptVersionResult,
  ScriptBacktestResult,
  StrategyList,
  StrategyOverviewItem,
  StrategyOverviewResult,
} from "./application/authoring";
import type {
  CheckScriptDeploymentResult,
  CheckScriptLiveDeploymentResult,
  DeploymentPreviewResult,
  StartScriptDeploymentResult,
} from "./application/authoringDeployments";
import type {
  DeploymentActionResult,
  ResumeDormantResult,
  SwitchVersionResult,
} from "./application/deployment/lifecycle";
import type {
  LivePositionDrift,
  LiveStopResult,
} from "./application/deployment/live/liveLifecycle";
import type {
  LiveStartCheck,
  LiveStartReport,
} from "./application/deployment/live/liveStartReport";
import type { LiveKillSwitchPauseResult } from "./application/deployment/live/liveTrading";
import type { StrategyDetail } from "./application/deployment/performance";
import type {
  LiveStartReason,
  LiveStartWarning,
  StartLiveDeploymentResult,
} from "./application/deployment/startLive";
import type { StopDeploymentResult } from "./application/deployment/stop";
import type {
  DeploymentListItem,
  DeploymentView,
  SequencedDeploymentEvent,
} from "./application/deployments";
import type {
  CustomObservationDeployment,
  CustomObservationDetail,
  CustomObservationIssue,
  CustomObservationListItem,
  CustomObservationResult,
  CustomObservationUse,
  ObservationUpdate,
  SaveCustomObservationResult,
  UpdateStrategyObservationsResult,
} from "./application/observations/observationLibrary";
import type { QuotaUsage } from "./application/quota";
import type { InvalidStrategyRequest } from "./application/strategyRpc";
import * as contract from "./contract";
import type { BacktestableRange, TimeRange } from "./domain/archive/coverage";
import type { EquityPoint } from "./domain/calculators/backtestSummary";
import type { DeploymentPerformance } from "./domain/calculators/deploymentPerformance";
import type { BacktestError } from "./domain/engine/backtest";
import type {
  Deployment,
  DeploymentAccount,
  DeploymentEvent,
  DeploymentMode,
  DeploymentStatus,
  PauseReason,
  StopReason,
} from "./domain/entities/deployment";
import type {
  BacktestDetails,
  BacktestRecord,
  BacktestReport,
  Provenance,
  StoredRunConfig,
  StrategyBot,
  StrategyScript,
  StrategyVersion,
  StrategyVersionSummary,
} from "./domain/entities/strategy";
import type { StrategyGuide } from "./domain/guide/strategyGuide";
import type { ParamDeclaration } from "./domain/signal/dsl";
import type { ScriptIssue } from "./domain/signal/scriptError";
import type {
  CustomInputBinding,
  PinnedCustomObservation,
  StructuredAction,
  StructuredCondition,
  StructuredExitManagementAction,
  StructuredLevel,
  StructuredNumericValue,
  StructuredObservation,
  StructuredObservationRef,
  StructuredParameter,
  StructuredStrategyDefinition,
  StructuredStrategyIssue,
} from "./domain/structured/definition";
import type { OfficialTemplateListing } from "./domain/templates/officialTemplates";
import { LOOKBACK_UNITS } from "./domain/value-objects/lookback";
import { TIMEFRAMES } from "./domain/value-objects/timeframe";

// 契约 ⇄ 领域的双向一致（ADR-0319，SIG-228）：契约不能 import domain，线上形状由 TS 编译器从领域类型生成后各存一份；这里在
// tsc 层面守两边——领域值赋得进契约的入参形（服务端出口不丢字段、类型对得上），契约解析出的形赋得回领域类型（客户端拿到的
// 就是领域类型，不另手写线上类型）。改了领域类型而契约没跟上 → 这里编译不过。
function conforms<S extends z.ZodType, T>(
  ..._check: [
    [DeepReadonly<T>] extends [DeepReadonly<z.input<S>>] ? true : never,
    [z.output<S>] extends [T] ? true : never,
  ]
): void {
  // 只在编译期起作用：两个实参的类型就是断言
}

describe("strategy 契约与领域同形（编译期）", () => {
  it("视图与结果类型双向可赋值", () => {
    conforms<typeof contract.timeRangeSchema, TimeRange>(true, true);
    conforms<typeof contract.paramDeclarationSchema, ParamDeclaration>(true, true);
    conforms<typeof contract.provenanceSchema, Provenance>(true, true);
    conforms<typeof contract.strategyBotSchema, StrategyBot>(true, true);
    conforms<typeof contract.strategyScriptSchema, StrategyScript>(true, true);
    conforms<typeof contract.observationRefSchema, StructuredObservationRef>(true, true);
    conforms<typeof contract.numericValueSchema, StructuredNumericValue>(true, true);
    conforms<typeof contract.levelSchema, StructuredLevel>(true, true);
    conforms<typeof contract.structuredParameterSchema, StructuredParameter>(true, true);
    conforms<typeof contract.customInputBindingSchema, CustomInputBinding>(true, true);
    conforms<typeof contract.structuredObservationSchema, StructuredObservation>(true, true);
    conforms<typeof contract.pinnedCustomObservationSchema, PinnedCustomObservation>(true, true);
    conforms<typeof contract.structuredActionSchema, StructuredAction>(true, true);
    conforms<typeof contract.exitManagementActionSchema, StructuredExitManagementAction>(
      true,
      true,
    );
    conforms<typeof contract.structuredDefinitionSchema, StructuredStrategyDefinition>(true, true);
    conforms<typeof contract.strategyVersionSchema, StrategyVersion>(true, true);
    conforms<typeof contract.strategyVersionSummarySchema, StrategyVersionSummary>(true, true);
    conforms<typeof contract.storedRunConfigSchema, StoredRunConfig>(true, true);
    conforms<typeof contract.backtestErrorSchema, BacktestError>(true, true);
    conforms<typeof contract.backtestReportSchema, BacktestReport>(true, true);
    conforms<typeof contract.backtestRecordSchema, BacktestRecord>(true, true);
    conforms<typeof contract.equityPointSchema, EquityPoint>(true, true);
    conforms<typeof contract.backtestDetailsSchema, BacktestDetails>(true, true);
    conforms<typeof contract.backtestableRangeSchema, BacktestableRange>(true, true);
    conforms<typeof contract.officialTemplateSchema, OfficialTemplateListing>(true, true);
    conforms<typeof contract.deploymentSummarySchema, DeploymentSummary>(true, true);
    conforms<typeof contract.strategyOverviewItemSchema, StrategyOverviewItem>(true, true);
    conforms<typeof contract.strategyListSchema, StrategyList>(true, true);
    conforms<typeof contract.botStrategySchema, BotStrategy>(true, true);
    conforms<typeof contract.strategyDetailSchema, StrategyDetail>(true, true);
    conforms<typeof contract.quotaUsageSchema, QuotaUsage>(true, true);
    conforms<typeof contract.deploymentModeSchema, DeploymentMode>(true, true);
    conforms<typeof contract.deploymentStatusSchema, DeploymentStatus>(true, true);
    conforms<typeof contract.pauseReasonSchema, PauseReason>(true, true);
    conforms<typeof contract.stopReasonSchema, StopReason>(true, true);
    conforms<typeof contract.deploymentAccountSchema, DeploymentAccount>(true, true);
    conforms<typeof contract.deploymentEventSchema, DeploymentEvent>(true, true);
    conforms<typeof contract.deploymentSchema, Deployment>(true, true);
    conforms<typeof contract.deploymentListItemSchema, DeploymentListItem>(true, true);
    conforms<typeof contract.deploymentViewSchema, DeploymentView>(true, true);
    conforms<typeof contract.sequencedDeploymentEventSchema, SequencedDeploymentEvent>(true, true);
    conforms<typeof contract.deploymentPerformanceSchema, DeploymentPerformance>(true, true);
    conforms<typeof contract.liveStartCheckSchema, LiveStartCheck>(true, true);
    conforms<typeof contract.liveStartReasonSchema, LiveStartReason>(true, true);
    conforms<typeof contract.liveStartReportSchema, LiveStartReport>(true, true);
    conforms<typeof contract.liveStartWarningSchema, LiveStartWarning>(true, true);
    conforms<typeof contract.startLiveDeploymentResultSchema, StartLiveDeploymentResult>(
      true,
      true,
    );
    conforms<typeof contract.resumeDormantResultSchema, ResumeDormantResult>(true, true);
    conforms<typeof contract.livePositionDriftSchema, LivePositionDrift>(true, true);
    conforms<typeof contract.customObservationUseSchema, CustomObservationUse>(true, true);
    conforms<typeof contract.customObservationDeploymentSchema, CustomObservationDeployment>(
      true,
      true,
    );
    conforms<typeof contract.customObservationIssueSchema, CustomObservationIssue>(true, true);
    conforms<typeof contract.customObservationListItemSchema, CustomObservationListItem>(
      true,
      true,
    );
    conforms<typeof contract.customObservationDetailSchema, CustomObservationDetail>(true, true);
    conforms<typeof contract.observationUpdateSchema, ObservationUpdate>(true, true);
    conforms<typeof contract.structuredIssueSchema, StructuredStrategyIssue>(true, true);
    conforms<typeof contract.scriptIssueSchema, ScriptIssue>(true, true);
    conforms<typeof contract.strategyGuideSchema, StrategyGuide>(true, true);
    conforms<typeof contract.invalidRequestSchema, InvalidStrategyRequest>(true, true);
    conforms<typeof contract.strategyOverviewResultSchema, StrategyOverviewResult>(true, true);
    conforms<typeof contract.saveScriptVersionResultSchema, SaveScriptVersionResult>(true, true);
    conforms<typeof contract.scriptBacktestResultSchema, ScriptBacktestResult>(true, true);
    conforms<typeof contract.customObservationResultSchema, CustomObservationResult>(true, true);
    conforms<typeof contract.saveCustomObservationResultSchema, SaveCustomObservationResult>(
      true,
      true,
    );
    conforms<typeof contract.updateObservationsResultSchema, UpdateStrategyObservationsResult>(
      true,
      true,
    );
    conforms<typeof contract.checkDeploymentResultSchema, CheckScriptDeploymentResult>(true, true);
    conforms<typeof contract.deploymentPreviewResultSchema, DeploymentPreviewResult>(true, true);
    conforms<typeof contract.startDeploymentResultSchema, StartScriptDeploymentResult>(true, true);
    conforms<typeof contract.deploymentActionResultSchema, DeploymentActionResult>(true, true);
    conforms<typeof contract.stopDeploymentResultSchema, StopDeploymentResult>(true, true);
    conforms<typeof contract.switchVersionResultSchema, SwitchVersionResult>(true, true);
    conforms<typeof contract.checkLiveDeploymentResultSchema, CheckScriptLiveDeploymentResult>(
      true,
      true,
    );
    conforms<typeof contract.liveStopResultSchema, LiveStopResult>(true, true);
    conforms<typeof contract.killSwitchPauseResultSchema, LiveKillSwitchPauseResult>(true, true);
    conforms<typeof contract.structuredConditionSchema, StructuredCondition>(true, true);
    expect(true).toBe(true);
  });

  it("封闭枚举与 domain 同值", () => {
    expect(contract.TIMEFRAME_VALUES).toEqual(TIMEFRAMES);
    expect(contract.LOOKBACK_UNIT_VALUES).toEqual(LOOKBACK_UNITS);
  });
});
