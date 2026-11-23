// strategy Worker HTTP 面的客户端（SIGLA-1978 → 契约门 SIG-228）：端点、入参编码与响应解析全由 `@sigla/strategy/contract` 的描述符
// 派生，返回值就是领域类型（契约 ⇄ 领域同形由 `contractConformance.test.ts` 守）。两壳经 headless hook 调；token 由
// `withOwnerSession` 每次现读后传进来，这里不缓存。收发与错误映射在 `strategyHttp.ts`。
import { ContractResponseError, type EndpointInput } from "@sigla/contract-kit";

import type { BotStrategy, StrategyList, StrategyListFilter } from "../../application/authoring";
import type { ResumeDormantResult } from "../../application/deployment/lifecycle";
import type {
  LiveDriftChoice,
  LiveStopPosition,
} from "../../application/deployment/live/liveLifecycle";
import type { LiveStartReport } from "../../application/deployment/live/liveStartReport";
import type { StrategyDetail } from "../../application/deployment/performance";
import type { LiveStartSource } from "../../application/deployment/startLive";
import type {
  DeploymentListItem,
  DeploymentView,
  SequencedDeploymentEvent,
} from "../../application/deployments";
import type {
  CustomObservationDetail,
  CustomObservationListItem,
  ObservationUpdate,
} from "../../application/observations/observationLibrary";
import type { QuotaUsage } from "../../application/quota";
import type { CursorPage } from "../../application/requests";
import {
  backtestableRangeEndpoint,
  backtestDetailsEndpoint,
  botStrategiesEndpoint,
  createDeploymentEndpoint,
  createRunConfigEndpoint,
  createStrategyEndpoint,
  deleteStrategyEndpoint,
  deploymentEquityEndpoint,
  deploymentEventsEndpoint,
  deploymentPerformanceEndpoint,
  getBacktestEndpoint,
  getDeploymentEndpoint,
  getObservationEndpoint,
  getRunConfigEndpoint,
  getVersionEndpoint,
  listBacktestsEndpoint,
  listDeploymentsEndpoint,
  listObservationsEndpoint,
  listStrategiesEndpoint,
  listTemplatesEndpoint,
  liveStartChecksEndpoint,
  muteDeploymentEndpoint,
  pauseDeploymentEndpoint,
  quotaEndpoint,
  renameStrategyEndpoint,
  resumeDeploymentEndpoint,
  resumeDormantDeploymentsEndpoint,
  runBacktestEndpoint,
  saveVersionEndpoint,
  stopDeploymentEndpoint,
  strategyDetailEndpoint,
  switchDeploymentVersionEndpoint,
  updateRunConfigEndpoint,
  updateStrategyObservationsEndpoint,
} from "../../contract";
import type { BacktestableRange } from "../../domain/archive/coverage";
import type { EquityPoint } from "../../domain/calculators/backtestSummary";
import type { DeploymentPerformance } from "../../domain/calculators/deploymentPerformance";
import type { Deployment, DeploymentEvent } from "../../domain/entities/deployment";
import type {
  BacktestDetails,
  BacktestRecord,
  StoredRunConfig,
  StrategyScript,
  StrategyVersion,
} from "../../domain/entities/strategy";
import type { StructuredStrategyDefinition } from "../../domain/structured/definition";
import type { OfficialTemplateListing } from "../../domain/templates/officialTemplates";
import type { Timeframe } from "../../domain/value-objects/timeframe";
import { MALFORMED_RESPONSE, StrategyApiError } from "./strategyApiError";
import { createStrategyClients } from "./strategyHttp";

export type CreateStrategyInput = EndpointInput<typeof createStrategyEndpoint>;
/** 存版本：官方模板 id、脚本源码或结构化定义三选一（定义在客户端就按领域类型给）。 */
export type SaveVersionInput =
  | { readonly templateId: string }
  | { readonly source: string }
  | { readonly definition: StructuredStrategyDefinition };
/** 运行配置的内容（缺省值可省；格式与区间由服务端 domain schema 判）。 */
export type RunConfigInput = Omit<EndpointInput<typeof createRunConfigEndpoint>, "scriptId">;
/** 运行配置给 id，或直接给内容（同一个脚本下按内容复用）。 */
export type RunBacktestInput = EndpointInput<typeof runBacktestEndpoint>;
/** 模拟（`mode` 缺省）或实盘（`mode: "live"`，只在手机上，spec §11.7）：照抄一个模拟部署，或版本 + 运行配置。 */
export type StartDeploymentInput = EndpointInput<typeof createDeploymentEndpoint>;
export type StartLiveDeploymentInput = StartDeploymentInput & { readonly mode: "live" };

/** 列表的翻页参数：`before` 传上一页的 `nextBefore`。 */
export interface PageInput {
  readonly limit?: number;
  readonly before?: string;
}

export interface BacktestListInput extends PageInput {
  readonly versionId?: string;
}

export interface DeploymentListInput extends PageInput {
  readonly status?: "active" | "stopped";
}

export interface DeploymentEventsInput extends PageInput {
  readonly kind?: readonly DeploymentEvent["kind"][];
}

/** 「更新到新版观察点」存出的新版本与改了哪几条（SIG-202）。 */
export interface ObservationUpdateRun {
  readonly version: StrategyVersion;
  readonly updates: readonly ObservationUpdate[];
}

export interface BacktestRun {
  readonly backtest: BacktestRecord;
  /** 命中结果复用（不计配额）。 */
  readonly reused: boolean;
}

export interface StrategyApi {
  listTemplates(): Promise<readonly OfficialTemplateListing[]>;
  /** 概览 + 顶部汇总（SIGLA-2186）；可只看归属某个 Bot 的（SIGLA-2187）。 */
  listStrategies(filter?: StrategyListFilter): Promise<StrategyList>;
  /** 归属这个 Bot 的策略，带活跃部署数与其中的实盘数（SIGLA-2187）。 */
  listBotStrategies(botId: string): Promise<readonly BotStrategy[]>;
  createStrategy(input: CreateStrategyInput): Promise<StrategyScript>;
  renameStrategy(scriptId: string, name: string): Promise<StrategyScript>;
  deleteStrategy(scriptId: string): Promise<void>;
  getStrategy(scriptId: string): Promise<StrategyDetail>;
  saveVersion(scriptId: string, input: SaveVersionInput): Promise<StrategyVersion>;
  getVersion(versionId: string): Promise<StrategyVersion>;
  createRunConfig(scriptId: string, config: RunConfigInput): Promise<StoredRunConfig>;
  getRunConfig(runConfigId: string): Promise<StoredRunConfig>;
  updateRunConfig(runConfigId: string, config: RunConfigInput): Promise<StoredRunConfig>;
  getBacktestableRange(coin: string, interval: Timeframe): Promise<BacktestableRange>;
  listBacktests(scriptId: string, input: BacktestListInput): Promise<CursorPage<BacktestRecord>>;
  runBacktest(input: RunBacktestInput): Promise<BacktestRun>;
  getBacktest(backtestId: string): Promise<BacktestRecord>;
  getBacktestDetails(backtestId: string): Promise<BacktestDetails>;
  getQuota(): Promise<QuotaUsage>;
  listDeployments(input: DeploymentListInput): Promise<CursorPage<DeploymentListItem>>;
  startDeployment(input: StartDeploymentInput): Promise<Deployment>;
  /**
   * 开实盘的检查步（SIGLA-2053）：逐条通过 / 不通过 / 警告与数字。实盘开关关着 403 `LIVE_DISABLED`，来源找不到 404，
   * 不是模拟部署 409 `SOURCE_NOT_PAPER`。
   */
  getLiveStartChecks(source: LiveStartSource): Promise<LiveStartReport>;
  /** 开实盘：预检不过 422（错误码 = 第一条原因，如 `set_leverage_failed`），不在手机上 403 `phone_only`。 */
  startLiveDeployment(input: StartLiveDeploymentInput): Promise<Deployment>;
  getDeployment(deploymentId: string): Promise<DeploymentView>;
  getDeploymentEquity(deploymentId: string): Promise<readonly EquityPoint[]>;
  getDeploymentPerformance(deploymentId: string): Promise<DeploymentPerformance>;
  listDeploymentEvents(
    deploymentId: string,
    input: DeploymentEventsInput,
  ): Promise<CursorPage<SequencedDeploymentEvent>>;
  pauseDeployment(deploymentId: string): Promise<Deployment>;
  /** `drift: "actual"`：实盘有仓位偏差时按交易所上的实际仓位继续（SIGLA-2048）。 */
  resumeDeployment(deploymentId: string, drift?: LiveDriftChoice): Promise<Deployment>;
  switchDeploymentVersion(deploymentId: string, versionId: string): Promise<Deployment>;
  muteDeployment(deploymentId: string, muted: boolean): Promise<Deployment>;
  /** 实盘二选一：`close` 平仓后停（服务端缺省）/ `keep` 只撤开仓单、仓位交给所有者；模拟只有平仓。 */
  stopDeployment(deploymentId: string, position?: LiveStopPosition): Promise<Deployment>;
  resumeDormantDeployments(): Promise<ResumeDormantResult>;
  /** 观察点库（SIG-202）：最新修订（不带代码），每条带「被哪些策略的哪一版引用」。 */
  listObservations(): Promise<readonly CustomObservationListItem[]>;
  /** 一条的某个修订（缺省最新），带代码（⋯ → View code）；不存在 404 `OBSERVATION_NOT_FOUND`。 */
  getObservation(observationId: string, revision?: number): Promise<CustomObservationDetail>;
  /**
   * 「Update」：策略最新版本里落后的观察点（缺省全部，或只这几条）更新到库里最新，存成新版本；已是最新 409 `UP_TO_DATE`，
   * 新修订让定义校验不过 422（带 `issues`）。
   */
  updateStrategyObservations(
    scriptId: string,
    observationIds?: readonly string[],
  ): Promise<ObservationUpdateRun>;
}

const ENDPOINTS = {
  listTemplates: listTemplatesEndpoint,
  listStrategies: listStrategiesEndpoint,
  createStrategy: createStrategyEndpoint,
  renameStrategy: renameStrategyEndpoint,
  deleteStrategy: deleteStrategyEndpoint,
  botStrategies: botStrategiesEndpoint,
  strategyDetail: strategyDetailEndpoint,
  saveVersion: saveVersionEndpoint,
  getVersion: getVersionEndpoint,
  createRunConfig: createRunConfigEndpoint,
  getRunConfig: getRunConfigEndpoint,
  updateRunConfig: updateRunConfigEndpoint,
  backtestableRange: backtestableRangeEndpoint,
  quota: quotaEndpoint,
  runBacktest: runBacktestEndpoint,
  getBacktest: getBacktestEndpoint,
  listBacktests: listBacktestsEndpoint,
  backtestDetails: backtestDetailsEndpoint,
  listDeployments: listDeploymentsEndpoint,
  createDeployment: createDeploymentEndpoint,
  liveStartChecks: liveStartChecksEndpoint,
  resumeDormant: resumeDormantDeploymentsEndpoint,
  getDeployment: getDeploymentEndpoint,
  deploymentEquity: deploymentEquityEndpoint,
  deploymentPerformance: deploymentPerformanceEndpoint,
  deploymentEvents: deploymentEventsEndpoint,
  pause: pauseDeploymentEndpoint,
  resume: resumeDeploymentEndpoint,
  switchVersion: switchDeploymentVersionEndpoint,
  mute: muteDeploymentEndpoint,
  stop: stopDeploymentEndpoint,
  listObservations: listObservationsEndpoint,
  getObservation: getObservationEndpoint,
  updateObservations: updateStrategyObservationsEndpoint,
} as const;

/** 响应不合契约（服务端发了坏形状）→ 与旧信封校验同一个错误码。 */
async function checked<T>(response: Promise<T>): Promise<T> {
  try {
    return await response;
  } catch (error) {
    if (error instanceof ContractResponseError)
      throw new StrategyApiError({ code: MALFORMED_RESPONSE });
    throw error;
  }
}

/** 列表响应 `{ <key>: [...], nextBefore }` → 一页。 */
function pageOf<T>(items: readonly T[], nextBefore: string | null): CursorPage<T> {
  return { items, nextBefore };
}

export function createStrategyApi(origin: string, accessToken: string): StrategyApi {
  const { call, long } = createStrategyClients(origin, accessToken, ENDPOINTS);

  return {
    listObservations: async () => (await checked(call.listObservations())).observations,
    getObservation: async (observationId, revision) =>
      (
        await checked(
          call.getObservation({ observationId, ...(revision === undefined ? {} : { revision }) }),
        )
      ).observation,
    updateStrategyObservations: async (scriptId, observationIds) =>
      checked(
        call.updateObservations({
          scriptId,
          ...(observationIds === undefined ? {} : { observationIds: [...observationIds] }),
        }),
      ),
    listTemplates: async () => (await checked(call.listTemplates())).templates,
    listStrategies: async (filter = {}) =>
      checked(call.listStrategies(filter.botId === undefined ? {} : { botId: filter.botId })),
    listBotStrategies: async (botId) => (await checked(call.botStrategies({ botId }))).strategies,
    createStrategy: async (input) => (await checked(call.createStrategy(input))).script,
    renameStrategy: async (scriptId, name) =>
      (await checked(call.renameStrategy({ scriptId, name }))).script,
    deleteStrategy: (scriptId) => checked(call.deleteStrategy({ scriptId })),
    getStrategy: async (scriptId) => checked(call.strategyDetail({ scriptId })),
    saveVersion: async (scriptId, input) =>
      (await checked(call.saveVersion({ scriptId, ...input }))).version,
    getVersion: async (versionId) => (await checked(call.getVersion({ versionId }))).version,
    createRunConfig: async (scriptId, config) =>
      (await checked(call.createRunConfig({ scriptId, ...config }))).runConfig,
    getRunConfig: async (runConfigId) =>
      (await checked(call.getRunConfig({ runConfigId }))).runConfig,
    updateRunConfig: async (runConfigId, config) =>
      (await checked(call.updateRunConfig({ runConfigId, ...config }))).runConfig,
    getBacktestableRange: async (coin, interval) =>
      (await checked(call.backtestableRange({ coin, interval }))).range,
    listBacktests: async (scriptId, input) => {
      const body = await checked(call.listBacktests({ scriptId, ...input }));
      return pageOf(body.backtests, body.nextBefore);
    },
    runBacktest: async (input) => checked(long.runBacktest(input)),
    getBacktest: async (backtestId) => (await checked(call.getBacktest({ backtestId }))).backtest,
    getBacktestDetails: async (backtestId) =>
      (await checked(call.backtestDetails({ backtestId }))).details,
    getQuota: async () => checked(call.quota()),
    listDeployments: async (input) => {
      const body = await checked(call.listDeployments(input));
      return pageOf(body.deployments, body.nextBefore);
    },
    startDeployment: async (input) => (await checked(long.createDeployment(input))).deployment,
    getLiveStartChecks: async (source) => checked(call.liveStartChecks(source)),
    startLiveDeployment: async (input) => (await checked(long.createDeployment(input))).deployment,
    getDeployment: async (deploymentId) => checked(call.getDeployment({ deploymentId })),
    getDeploymentEquity: async (deploymentId) =>
      (await checked(call.deploymentEquity({ deploymentId }))).equityCurve,
    getDeploymentPerformance: async (deploymentId) =>
      (await checked(call.deploymentPerformance({ deploymentId }))).performance,
    listDeploymentEvents: async (deploymentId, { kind, ...page }) => {
      const body = await checked(
        call.deploymentEvents({
          deploymentId,
          ...page,
          ...(kind === undefined ? {} : { kind: kind.join(",") }),
        }),
      );
      return pageOf(body.events, body.nextBefore);
    },
    pauseDeployment: async (deploymentId) =>
      (await checked(call.pause({ deploymentId }))).deployment,
    resumeDeployment: async (deploymentId, drift) =>
      (await checked(long.resume({ deploymentId, ...(drift === undefined ? {} : { drift }) })))
        .deployment,
    switchDeploymentVersion: async (deploymentId, versionId) =>
      (await checked(long.switchVersion({ deploymentId, versionId }))).deployment,
    muteDeployment: async (deploymentId, muted) =>
      (await checked(call.mute({ deploymentId, muted }))).deployment,
    stopDeployment: async (deploymentId, position) =>
      (await checked(call.stop({ deploymentId, ...(position === undefined ? {} : { position }) })))
        .deployment,
    resumeDormantDeployments: async () => checked(long.resumeDormant()),
  };
}
