import type { z } from "zod";

import type { StrategyDeploymentToolName, StrategyToolName } from "@sigla/agent-tooling";

import type { ScriptBacktestRequestSchema, StrategyRpcPort } from "../../server";
import { customObservationListOutput, customObservationOutput } from "./customObservationOutputs";
import { strategyRpcBot, type StrategyCallerBot } from "./strategyCaller";
import {
  executeDeploymentChange,
  prepareDeploymentChange,
  type DeploymentChangeExecuted,
  type DeploymentChangePrepared,
} from "./strategyDeployments";
import { backtestToolOutput, strategyDetailOutput, strategyListOutput } from "./strategyOutputs";
import { reachOf, UNREACHABLE, type Reach } from "./strategyRpcReach";
import {
  DEFAULT_BACKTEST_LOOKBACK,
  GetCustomObservationInputSchema,
  GetStrategyInputSchema,
  RunBacktestInputSchema,
  SaveCustomObservationInputSchema,
  SaveStrategyVersionInputSchema,
  strategyToolError,
  type RunBacktestInput,
  type SaveStrategyVersionInput,
  type StrategyToolErrorCode,
} from "./strategyTools";

export interface StrategyToolServiceDeps {
  /** strategy Worker 的 `StrategyRpc`（apps/bot 的 `STRATEGY` service binding）。 */
  readonly strategy: () => StrategyRpcPort;
  /** RPC 本身失败（binding 抛错）：给壳记运营日志用（只记事件与异常类名，不记入参——可能夹带脚本内容，spec §9）。 */
  readonly onUnreachable?: (
    tool: StrategyToolName | StrategyDeploymentToolName,
    error: unknown,
  ) => void;
}

/**
 * 一次调用的上下文：所有者身份由 Bot 给（它验过会话，ADR-0231 §2）；`bot` = 发起调用的 Bot 与对话，存版本、开部署时带给
 * strategy 记出处（SIGLA-2188）。
 */
export interface StrategyToolContext {
  readonly ownerId: string;
  readonly bot: StrategyCallerBot;
}

/** 执行审批里的意图时多带开实盘的授权（手机上批准那张 `live_deployment` 审批、由执行环境发的授权 id，SIG-90）。 */
export interface StrategyDeploymentExecutionContext extends StrategyToolContext {
  readonly grantId?: string;
}

/** 调用结果：给模型的输出 + harness 落 `run_tool_calls` 的错误码（结构化失败也照常回输出，不抛）。 */
export interface StrategyToolOutcome {
  readonly output: unknown;
  readonly errorCode: StrategyToolErrorCode | null;
}

const ok = (output: unknown): StrategyToolOutcome => ({ output, errorCode: null });

const fail = (code: StrategyToolErrorCode, detail?: string): StrategyToolOutcome => ({
  output: strategyToolError(code, detail),
  errorCode: code,
});

/**
 * 策略脚本 tool（SIGLA-1876，ADR-0231）：入参校验 → `StrategyRpc` 请求 → 给模型的输出（+ 回测卡）。只有 RPC 本身失败才回
 * `strategy_unavailable`、不抛给 harness（同网页类的供应商失败）；结果映射出错是本侧 bug，照常抛（Run 里记成 tool 出错）。
 * 存版本 / 跑回测借用 read（事实表），这里不建审批。
 */
export class StrategyToolService {
  private readonly deps: StrategyToolServiceDeps;

  constructor(deps: StrategyToolServiceDeps) {
    this.deps = deps;
  }

  run(
    name: StrategyToolName,
    input: unknown,
    { ownerId, bot }: StrategyToolContext,
  ): Promise<StrategyToolOutcome> {
    const reach = this.reach(name);
    switch (name) {
      case "get_strategy_guide":
        return getStrategyGuide(reach);
      case "list_strategies":
        return listStrategies(reach, ownerId);
      case "get_strategy":
        return getStrategy(reach, ownerId, input);
      case "save_strategy_version":
        return saveStrategyVersion(reach, ownerId, input, bot);
      case "run_backtest":
        return runBacktest(reach, ownerId, input);
      case "list_custom_observations":
        return listCustomObservations(reach, ownerId);
      case "get_custom_observation":
        return getCustomObservation(reach, ownerId, input);
      case "save_custom_observation":
        return saveCustomObservation(reach, ownerId, input, bot);
    }
  }

  /**
   * 部署管理（模拟 SIGLA-1880、实盘 SIGLA-2056）建确认卡之前：校验入参、读 strategy 的检查 / 快照（不写任何东西）→ 意图 + `strategy.deployment`
   * 卡；不能做（找不到 / 已停止 / 配额满…）直接回结构化失败，不建卡。
   */
  prepareDeploymentChange(
    name: StrategyDeploymentToolName,
    input: unknown,
    { ownerId }: Pick<StrategyToolContext, "ownerId">,
  ): Promise<DeploymentChangePrepared> {
    return prepareDeploymentChange(this.reach(name), ownerId, name, input);
  }

  /** 用户批准后执行审批里存的那份意图（审批执行表调它）；`ok` = 做成了，`result` 原样进回执。 */
  executeDeploymentChange(
    name: StrategyDeploymentToolName,
    intent: unknown,
    { ownerId, bot, grantId }: StrategyDeploymentExecutionContext,
  ): Promise<DeploymentChangeExecuted> {
    return executeDeploymentChange(this.reach(name), ownerId, name, intent, {
      bot,
      ...(grantId === undefined ? {} : { grantId }),
    });
  }

  private reach(tool: StrategyToolName | StrategyDeploymentToolName): Reach {
    return reachOf(this.deps.strategy, (error) => this.deps.onUnreachable?.(tool, error));
  }
}

async function getStrategyGuide(reach: Reach): Promise<StrategyToolOutcome> {
  const guide = await reach((strategy) => strategy.guide({}));
  if (guide === UNREACHABLE) return fail("strategy_unavailable");
  return ok({ dslVersion: guide.dslVersion, guide: guide.text });
}

async function listStrategies(reach: Reach, ownerId: string): Promise<StrategyToolOutcome> {
  const items = await reach((strategy) => strategy.listStrategies({ ownerId }));
  if (items === UNREACHABLE) return fail("strategy_unavailable");
  return ok(strategyListOutput(items));
}

async function getStrategy(
  reach: Reach,
  ownerId: string,
  input: unknown,
): Promise<StrategyToolOutcome> {
  const parsed = GetStrategyInputSchema.safeParse(input);
  if (!parsed.success) return fail("invalid_input", parsed.error.issues[0]?.message);
  const { strategyId, versionId } = parsed.data;
  const result = await reach((strategy) =>
    strategy.getStrategy({
      ownerId,
      request: {
        scriptId: strategyId,
        ...(versionId === undefined ? {} : { versionId }),
      },
    }),
  );
  if (result === UNREACHABLE) return fail("strategy_unavailable");
  if (result.ok) return ok(strategyDetailOutput(result.overview));
  return fail(result.error === "script_not_found" ? "strategy_not_found" : "version_not_found");
}

async function saveStrategyVersion(
  reach: Reach,
  ownerId: string,
  input: unknown,
  bot: StrategyCallerBot,
): Promise<StrategyToolOutcome> {
  const parsed = SaveStrategyVersionInputSchema.safeParse(input);
  if (!parsed.success) return fail("invalid_input", parsed.error.issues[0]?.message);
  const result = await reach((strategy) =>
    strategy.saveStrategyVersion({
      ownerId,
      request: {
        ...saveRequest(parsed.data),
        bot: strategyRpcBot(bot),
      },
    }),
  );
  if (result === UNREACHABLE) return fail("strategy_unavailable");
  if (result.ok) {
    return ok({
      strategy: { strategyId: result.script.id, name: result.script.name },
      version: {
        versionId: result.version.id,
        number: result.version.number,
        params: result.version.params,
      },
    });
  }
  switch (result.error) {
    case "script_not_found":
      return fail("strategy_not_found");
    case "unknown_market":
      return fail("unknown_market", `Unknown observation coin ${result.coin}.`);
    case "invalid_request":
      return fail("invalid_input", result.message);
    case "invalid_script":
    case "invalid_definition":
      return {
        output: { ...strategyToolError(result.error), issues: result.issues },
        errorCode: result.error,
      };
  }
}

async function runBacktest(
  reach: Reach,
  ownerId: string,
  input: unknown,
): Promise<StrategyToolOutcome> {
  const parsed = RunBacktestInputSchema.safeParse(input);
  if (!parsed.success) return fail("invalid_input", parsed.error.issues[0]?.message);
  const result = await reach((strategy) =>
    strategy.runStrategyBacktest({ ownerId, request: backtestRequest(parsed.data) }),
  );
  if (result === UNREACHABLE) return fail("strategy_unavailable");
  if (result.ok) return ok(backtestToolOutput(result));
  switch (result.error) {
    case "version_not_found":
      return fail("version_not_found");
    case "unknown_market":
      return fail(
        "unknown_market",
        "coin" in result ? `Unknown observation coin ${result.coin}.` : undefined,
      );
    case "invalid_request":
      return fail("invalid_input", result.message);
    case "quota_exceeded": {
      const resetsAt = new Date(result.resetsAt).toISOString();
      return {
        output: {
          ...strategyToolError("backtest_quota_exceeded", `It resets at ${resetsAt}.`),
          resetsAt,
        },
        errorCode: "backtest_quota_exceeded",
      };
    }
  }
}

async function listCustomObservations(reach: Reach, ownerId: string): Promise<StrategyToolOutcome> {
  const items = await reach((strategy) => strategy.listCustomObservations({ ownerId }));
  if (items === UNREACHABLE) return fail("strategy_unavailable");
  return ok(customObservationListOutput(items));
}

async function getCustomObservation(
  reach: Reach,
  ownerId: string,
  input: unknown,
): Promise<StrategyToolOutcome> {
  const parsed = GetCustomObservationInputSchema.safeParse(input);
  if (!parsed.success) return fail("invalid_input", parsed.error.issues[0]?.message);
  const { observationId, revision } = parsed.data;
  const result = await reach((strategy) =>
    strategy.getCustomObservation({
      ownerId,
      request: {
        observationId,
        ...(revision === undefined ? {} : { revision }),
      },
    }),
  );
  if (result === UNREACHABLE) return fail("strategy_unavailable");
  if (result.ok) return ok(customObservationOutput(result.observation, { withCode: true }));
  return result.error === "invalid_request"
    ? fail("invalid_input", result.message)
    : fail("observation_not_found");
}

async function saveCustomObservation(
  reach: Reach,
  ownerId: string,
  input: unknown,
  bot: StrategyCallerBot,
): Promise<StrategyToolOutcome> {
  const parsed = SaveCustomObservationInputSchema.safeParse(input);
  if (!parsed.success) return fail("invalid_input", parsed.error.issues[0]?.message);
  const { observationId, ...content } = parsed.data;
  const result = await reach((strategy) =>
    strategy.saveCustomObservation({
      ownerId,
      request: {
        ...(observationId === undefined ? {} : { observationId }),
        ...content,
        bot: strategyRpcBot(bot),
      },
    }),
  );
  if (result === UNREACHABLE) return fail("strategy_unavailable");
  if (result.ok) return ok(customObservationOutput(result.observation, { withCode: false }));
  switch (result.error) {
    case "observation_not_found":
      return fail("observation_not_found");
    case "revision_conflict":
      return {
        output: {
          ...strategyToolError("observation_revision_conflict"),
          latestRevision: result.latestRevision,
        },
        errorCode: "observation_revision_conflict",
      };
    case "invalid_request":
      return fail("invalid_input", result.message);
    case "invalid_observation":
      return {
        output: { ...strategyToolError("invalid_observation"), issues: result.issues },
        errorCode: "invalid_observation",
      };
  }
}

function saveRequest(input: SaveStrategyVersionInput) {
  const content =
    input.source === undefined ? { definition: input.definition } : { source: input.source };
  if (input.strategyId !== undefined) return { scriptId: input.strategyId, ...content };
  return {
    name: input.name ?? "",
    ...(input.description === undefined ? {} : { description: input.description }),
    ...content,
  };
}

/** 区间：`lookback` / `from`+`to`（ISO → ms）二选一，都没给 = 最近一年。 */
function backtestRequest(input: RunBacktestInput): z.input<typeof ScriptBacktestRequestSchema> {
  const base = { versionId: input.versionId, config: input.config };
  if (input.from !== undefined && input.to !== undefined) {
    return { ...base, from: Date.parse(input.from), to: Date.parse(input.to) };
  }
  return { ...base, lookback: input.lookback ?? DEFAULT_BACKTEST_LOOKBACK };
}
