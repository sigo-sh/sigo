import type {
  StrategyDeploymentAction,
  StrategyDeploymentCard,
  StrategyDeploymentToolName,
  StrategyStopPosition,
} from "@sigla/agent-tooling";

import type {
  BacktestError,
  CheckScriptDeploymentResult,
  CheckScriptLiveDeploymentResult,
  Deployment,
  DeploymentActionResult,
  DeploymentPreview,
  InvalidStrategyRequest,
  LiveStopResult,
  StartLiveDeploymentResult,
  StartScriptDeploymentResult,
  StopDeploymentResult,
  SwitchVersionResult,
} from "../../server";
import { strategyRpcBot, type StrategyCallerBot } from "./strategyCaller";
import { UNREACHABLE, type Reach } from "./strategyRpcReach";
import {
  LiveDeploymentTargetInputSchema,
  PaperDeploymentTargetInputSchema,
  StartLiveDeploymentInputSchema,
  StartPaperDeploymentInputSchema,
  StopLiveDeploymentInputSchema,
  StrategyDeploymentCardSchema,
  strategyToolError,
  SwitchDeploymentVersionInputSchema,
  type StrategyToolErrorCode,
} from "./strategyTools";
import type { StrategyToolOutcome } from "./StrategyToolService";

// 部署管理 tool（模拟 SIGLA-1880，ADR-0231 §1；实盘 SIGLA-2056，spec §11.7）：`persistent_change` 两步走。实盘只有开、暂停、
// 停止，走 strategy 的实盘入口（碰不到模拟部署）；开实盘的审批归交易执行环境（`live_deployment` 种类，只在手机上批，SIG-90）：批准后
// 执行环境发授权，bot 带着授权调 strategy 开部署。
// 1. 建确认卡前（`prepare`）：入参过 zod（意图 = 规范化后的入参），再读 strategy 的启动检查 / 部署快照——只读，不写任何东西；
//    不能做的（找不到、已停止、已暂停、同一版本、配额满…）直接回结构化失败、不建卡，能做的出意图 + `strategy.deployment` 卡。
// 2. 用户批准后（`execute`，审批执行表调）：执行审批里存的那份意图，结果原样进回执。strategy 侧会再判一遍（中间可能变了）。

/** 建卡前的结论：能做 → 意图 + 卡；不能做 → 给模型的结构化失败（同 `StrategyToolService.run` 的形状）。 */
export type DeploymentChangePrepared =
  | {
      readonly ok: true;
      readonly intent: unknown;
      readonly card: StrategyDeploymentCard;
      /** 开实盘才有（SIG-90）：写进执行环境实盘部署名册的币与策略版本，与确认卡一致。 */
      readonly live?: { readonly coin: string; readonly versionId: string };
    }
  | { readonly ok: false; readonly outcome: StrategyToolOutcome };

/** 执行结论：`ok` = 做成了（审批记 executed，否则 failed），`result` 进回执。 */
export interface DeploymentChangeExecuted {
  readonly ok: boolean;
  readonly result: unknown;
}

const rejected = (code: StrategyToolErrorCode, detail?: string): DeploymentChangePrepared => ({
  ok: false,
  outcome: { output: strategyToolError(code, detail), errorCode: code },
});

const ACTIONS: Readonly<Record<StrategyDeploymentToolName, StrategyDeploymentAction>> = {
  start_paper_deployment: "start",
  pause_paper_deployment: "pause",
  stop_paper_deployment: "stop",
  switch_deployment_version: "switch_version",
  start_live_deployment: "start",
  pause_live_deployment: "pause",
  stop_live_deployment: "stop",
};

/** 开实盘的检查 / 启动没过：全部原因带给模型（与卡上的失败），一条一条告诉用户。 */
type LiveStartFailure = Extract<
  CheckScriptLiveDeploymentResult | StartLiveDeploymentResult,
  { readonly ok: false }
>;
const liveStartBlocked = (failure: LiveStartFailure) => ({
  ...strategyToolError("live_start_blocked"),
  reasons: failure.reasons,
});

export async function prepareDeploymentChange(
  reach: Reach,
  ownerId: string,
  name: StrategyDeploymentToolName,
  input: unknown,
): Promise<DeploymentChangePrepared> {
  switch (name) {
    case "start_paper_deployment":
      return prepareStart(reach, ownerId, input);
    case "pause_paper_deployment":
    case "stop_paper_deployment":
    case "switch_deployment_version":
      return prepareOnDeployment(reach, ownerId, name, input);
    case "start_live_deployment":
      return prepareLiveStart(reach, ownerId, input);
    case "pause_live_deployment":
    case "stop_live_deployment":
      return prepareOnLiveDeployment(reach, ownerId, name, input);
  }
}

async function prepareStart(
  reach: Reach,
  ownerId: string,
  input: unknown,
): Promise<DeploymentChangePrepared> {
  const parsed = StartPaperDeploymentInputSchema.safeParse(input);
  if (!parsed.success) return rejected("invalid_input", parsed.error.issues[0]?.message);
  const intent = parsed.data;
  const checked = await reach((strategy) =>
    strategy.checkPaperDeployment({ ownerId, request: intent }),
  );
  if (checked === UNREACHABLE) return rejected("strategy_unavailable");
  if (!checked.ok) {
    if (checked.error === "invalid_request") return rejected("invalid_input", checked.message);
    const code = failureCode(checked);
    return rejected(
      code,
      code === "unknown_market" && "coin" in checked
        ? `Unknown observation coin ${checked.coin}.`
        : undefined,
    );
  }
  return {
    ok: true,
    intent,
    card: startCard(checked, {
      ...PAPER_CARD,
      maxDrawdownPct: intent.maxDrawdownPct ?? null,
      smallBacktest: null,
    }),
  };
}

/** 开实盘：检查不过带全部原因回给模型、不建卡；过了建「只能在手机上确认」的卡。 */
async function prepareLiveStart(
  reach: Reach,
  ownerId: string,
  input: unknown,
): Promise<DeploymentChangePrepared> {
  const parsed = StartLiveDeploymentInputSchema.safeParse(input);
  if (!parsed.success) return rejected("invalid_input", parsed.error.issues[0]?.message);
  const intent = parsed.data;
  const checked = await reach((strategy) =>
    strategy.checkLiveDeployment({ ownerId, request: intent }),
  );
  if (checked === UNREACHABLE) return rejected("strategy_unavailable");
  if (!checked.ok) {
    if (checked.error === "invalid_request") return rejected("invalid_input", checked.message);
    return {
      ok: false,
      outcome: { output: liveStartBlocked(checked), errorCode: "live_start_blocked" },
    };
  }
  return {
    ok: true,
    intent,
    live: { coin: checked.config.coin, versionId: intent.versionId },
    card: startCard(checked, {
      mode: "live",
      position: null,
      confirmOnPhone: true,
      maxDrawdownPct: checked.maxDrawdownPct,
      smallBacktest:
        checked.backtestSample?.small === true
          ? { days: checked.backtestSample.days, tradeCount: checked.backtestSample.tradeCount }
          : null,
    }),
  };
}

/** 暂停 / 停止实盘部署：读实盘快照，再按状态判能不能做（同模拟）；停止的卡带仓位处理。 */
async function prepareOnLiveDeployment(
  reach: Reach,
  ownerId: string,
  name: "pause_live_deployment" | "stop_live_deployment",
  input: unknown,
): Promise<DeploymentChangePrepared> {
  const parsed =
    name === "stop_live_deployment"
      ? StopLiveDeploymentInputSchema.safeParse(input)
      : LiveDeploymentTargetInputSchema.safeParse(input);
  if (!parsed.success) return rejected("invalid_input", parsed.error.issues[0]?.message);
  const intent: { readonly deploymentId: string; readonly position?: StrategyStopPosition } =
    parsed.data;
  const found = await reach((strategy) =>
    strategy.getLiveDeployment({ ownerId, request: { deploymentId: intent.deploymentId } }),
  );
  if (found === UNREACHABLE) return rejected("strategy_unavailable");
  if (!found.ok) return rejected(found.error);
  const { status } = found.preview.deployment;
  if (status === "stopped") return rejected("deployment_stopped");
  if (name === "pause_live_deployment" && status === "paused") {
    return rejected("deployment_already_paused");
  }
  return {
    ok: true,
    intent,
    card: deploymentCard(ACTIONS[name], found.preview, status, {
      mode: "live",
      position: intent.position ?? null,
      confirmOnPhone: false,
    }),
  };
}

/** 暂停 / 停止 / 换版本：先读部署快照（换版本带上目标版本一并校验），再按状态判能不能做。 */
async function prepareOnDeployment(
  reach: Reach,
  ownerId: string,
  name: "pause_paper_deployment" | "stop_paper_deployment" | "switch_deployment_version",
  input: unknown,
): Promise<DeploymentChangePrepared> {
  const parsed = (
    name === "switch_deployment_version"
      ? SwitchDeploymentVersionInputSchema
      : PaperDeploymentTargetInputSchema
  ).safeParse(input);
  if (!parsed.success) return rejected("invalid_input", parsed.error.issues[0]?.message);
  const intent: { readonly deploymentId: string; readonly versionId?: string } = parsed.data;
  const targetVersionId = intent.versionId;
  const found = await reach((strategy) =>
    strategy.getPaperDeployment({
      ownerId,
      request: {
        deploymentId: intent.deploymentId,
        ...(targetVersionId === undefined ? {} : { versionId: targetVersionId }),
      },
    }),
  );
  if (found === UNREACHABLE) return rejected("strategy_unavailable");
  if (!found.ok) return rejected(found.error);
  const { deployment } = found.preview;
  if (deployment.status === "stopped") return rejected("deployment_stopped");
  if (name === "pause_paper_deployment" && deployment.status === "paused") {
    return rejected("deployment_already_paused");
  }
  if (targetVersionId === deployment.versionId) return rejected("version_already_deployed");
  return {
    ok: true,
    intent,
    card: deploymentCard(ACTIONS[name], found.preview, deployment.status, PAPER_CARD),
  };
}

/** 卡上标模拟还是实盘的那几项：模拟恒不带仓位、任何端都能确认。 */
type CardMode = Pick<StrategyDeploymentCard, "mode" | "position" | "confirmOnPhone">;
const PAPER_CARD: CardMode = { mode: "paper", position: null, confirmOnPhone: false };

function startCard(
  checked: Extract<
    CheckScriptDeploymentResult | CheckScriptLiveDeploymentResult,
    { readonly ok: true }
  >,
  shown: CardMode & Pick<StrategyDeploymentCard, "maxDrawdownPct" | "smallBacktest">,
): StrategyDeploymentCard {
  const { config } = checked;
  return StrategyDeploymentCardSchema.parse({
    kind: "strategy.deployment",
    action: "start",
    ...shown,
    strategyId: checked.script.id,
    strategyName: checked.script.name,
    versionNumber: checked.version.number,
    targetVersionNumber: null,
    coin: config.coin,
    interval: config.interval,
    leverage: config.leverage,
    capital: config.initialCapital,
    deploymentId: null,
    status: null,
    equity: null,
  } satisfies StrategyDeploymentCard);
}

function deploymentCard(
  action: StrategyDeploymentAction,
  preview: DeploymentPreview,
  status: "running" | "paused",
  shown: CardMode,
): StrategyDeploymentCard {
  const { deployment, script, version, targetVersion, account } = preview;
  const { config } = deployment;
  return StrategyDeploymentCardSchema.parse({
    kind: "strategy.deployment",
    action,
    ...shown,
    strategyId: script.id,
    strategyName: script.name,
    versionNumber: version.number,
    targetVersionNumber: targetVersion?.number ?? null,
    coin: config.coin,
    interval: config.interval,
    leverage: config.leverage,
    capital: config.initialCapital,
    maxDrawdownPct: deployment.maxDrawdownPct,
    deploymentId: deployment.id,
    status,
    equity: account.equity,
    smallBacktest: null,
  } satisfies StrategyDeploymentCard);
}

// —— 批准后执行 ——

type DeploymentFailure = Extract<
  | StartScriptDeploymentResult
  | DeploymentActionResult
  | StopDeploymentResult
  | SwitchVersionResult
  | CheckScriptDeploymentResult
  | LiveStopResult
  | InvalidStrategyRequest,
  { readonly ok: false }
>;

/** strategy 的失败码 → tool 错误码。 */
function failureCode(failure: DeploymentFailure): StrategyToolErrorCode {
  switch (failure.error) {
    case "quota_exceeded":
      return "deployment_quota_exceeded";
    case "invalid_request":
      return "invalid_input";
    case "unknown_market":
      return "archiveUnavailable" in failure && failure.archiveUnavailable === true
        ? "no_market_data"
        : "unknown_market";
    default:
      return failure.error;
  }
}

function executionFailure(
  code: StrategyToolErrorCode,
  extra: object = {},
): DeploymentChangeExecuted {
  return { ok: false, result: { ok: false, ...strategyToolError(code), ...extra } };
}

/** 预热时脚本出错的位置（与源码无关的错误行列为 null）。 */
function scriptFailure({ code, location }: BacktestError) {
  return { code, line: location?.line ?? null, column: location?.column ?? null };
}

function settled(
  result:
    | StartScriptDeploymentResult
    | DeploymentActionResult
    | StopDeploymentResult
    | SwitchVersionResult
    | StartLiveDeploymentResult
    | LiveStopResult
    | InvalidStrategyRequest
    | typeof UNREACHABLE,
): DeploymentChangeExecuted {
  if (result === UNREACHABLE) return executionFailure("strategy_unavailable");
  if (result.ok)
    return { ok: true, result: { ok: true, deployment: deploymentResult(result.deployment) } };
  // 开实盘没开成（启动时又判了一遍）：原因一条条带上
  if ("reasons" in result) return { ok: false, result: { ok: false, ...liveStartBlocked(result) } };
  if (result.error === "script_failed") {
    return executionFailure("script_failed", { failure: scriptFailure(result.failure) });
  }
  if ("coin" in result) return executionFailure("unknown_market", { coin: result.coin });
  return executionFailure(failureCode(result));
}

function deploymentResult(deployment: Deployment) {
  return {
    deploymentId: deployment.id,
    status: deployment.status,
    versionId: deployment.versionId,
  };
}

export async function executeDeploymentChange(
  reach: Reach,
  ownerId: string,
  name: StrategyDeploymentToolName,
  intent: unknown,
  approved: {
    /** 建卡的 Bot 与对话：开部署时带给 strategy 记出处（SIGLA-2188）。暂停 / 停止 / 换版本没有出处可记。 */
    readonly bot: StrategyCallerBot;
    /**
     * 开实盘的授权（SIG-90）：手机上批准那张 `live_deployment` 审批、由交易执行环境发的授权 id；strategy 首笔写带着它，执行环境凭它把部署
     * 绑进实盘名册。开实盘必须有，其余动作不用。
     */
    readonly grantId?: string;
  },
): Promise<DeploymentChangeExecuted> {
  const { bot, grantId } = approved;
  switch (name) {
    case "start_paper_deployment": {
      const parsed = StartPaperDeploymentInputSchema.safeParse(intent);
      if (!parsed.success) return executionFailure("invalid_input");
      return settled(
        await reach((strategy) =>
          strategy.startPaperDeployment({
            ownerId,
            request: { ...parsed.data, bot: strategyRpcBot(bot) },
          }),
        ),
      );
    }
    case "pause_paper_deployment": {
      const parsed = PaperDeploymentTargetInputSchema.safeParse(intent);
      if (!parsed.success) return executionFailure("invalid_input");
      const { deploymentId } = parsed.data;
      return settled(
        await reach((strategy) => strategy.pausePaperDeployment({ ownerId, deploymentId })),
      );
    }
    case "stop_paper_deployment": {
      const parsed = PaperDeploymentTargetInputSchema.safeParse(intent);
      if (!parsed.success) return executionFailure("invalid_input");
      const { deploymentId } = parsed.data;
      return settled(
        await reach((strategy) => strategy.stopPaperDeployment({ ownerId, deploymentId })),
      );
    }
    case "switch_deployment_version": {
      const parsed = SwitchDeploymentVersionInputSchema.safeParse(intent);
      if (!parsed.success) return executionFailure("invalid_input");
      return settled(
        await reach((strategy) =>
          strategy.switchDeploymentVersion({ ownerId, request: parsed.data }),
        ),
      );
    }
    case "start_live_deployment": {
      const parsed = StartLiveDeploymentInputSchema.safeParse(intent);
      if (!parsed.success) return executionFailure("invalid_input");
      if (grantId === undefined) return executionFailure("invalid_input");
      return settled(
        await reach((strategy) =>
          strategy.startLiveDeployment({
            ownerId,
            request: { ...parsed.data, bot: strategyRpcBot(bot) },
            grantId,
          }),
        ),
      );
    }
    case "pause_live_deployment": {
      const parsed = LiveDeploymentTargetInputSchema.safeParse(intent);
      if (!parsed.success) return executionFailure("invalid_input");
      const { deploymentId } = parsed.data;
      return settled(
        await reach((strategy) => strategy.pauseLiveDeployment({ ownerId, deploymentId })),
      );
    }
    case "stop_live_deployment": {
      const parsed = StopLiveDeploymentInputSchema.safeParse(intent);
      if (!parsed.success) return executionFailure("invalid_input");
      const { deploymentId, position } = parsed.data;
      return settled(
        await reach((strategy) => strategy.stopLiveDeployment({ ownerId, deploymentId, position })),
      );
    }
  }
}
