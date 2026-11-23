// 模拟部署确认卡的读模型（SIGLA-1880，ADR-0231 §1）：四个部署管理 tool（启动 / 暂停 / 停止 / 换版本）共用一张 `strategy.deployment`
// 卡，按 `action` 分支渲染。卡按即时输出里的预览快照渲染（建审批那一刻从 strategy 读的，不读模型的复述）、状态取该审批的回执；
// 从线程读回来的形状逐字段校验，坏形状不出卡。基础版没有单独的回执行：结论就在这张卡上。
import type { UIMessage } from "ai";

import {
  approvalCallsOf,
  approvalSettledOf,
  STRATEGY_DEPLOYMENT_ACTIONS,
  STRATEGY_DEPLOYMENT_FAILURE_CODES,
  STRATEGY_DEPLOYMENT_MODES,
  STRATEGY_DEPLOYMENT_TOOL_NAMES,
  STRATEGY_INTERVALS,
  STRATEGY_STOP_POSITIONS,
  type ApprovalCallBase,
  type ApprovalCardStatus,
  type ApprovalThreadIndex,
  type SkillInContext,
  type StrategyDeploymentCard,
  type TaintSource,
} from "@sigla/agent-tooling";
import { isNullableString, isOneOf, isRecord } from "@sigla/shared-kernel/server";

/** 同 venue 写卡：待确认 / 做成了 / 没做成 / 拒绝 / 过期。 */
export type StrategyDeploymentStatus = ApprovalCardStatus;
/** 卡上「没做成」的原因：tool 回的失败码 + 驱逐打断 / 本侧出错。 */
export type StrategyDeploymentFailureCode =
  (typeof STRATEGY_DEPLOYMENT_FAILURE_CODES)[number] | "interrupted" | "internal";

/** 预热时脚本出错的位置（与源码无关的错误行列为 null）。 */
export interface StrategyDeploymentScriptError {
  readonly code: string;
  readonly line: number | null;
  readonly column: number | null;
}

export interface StrategyDeploymentOutcome {
  readonly status: Exclude<StrategyDeploymentStatus, "pending">;
  readonly failure?: StrategyDeploymentFailureCode;
  /** 仅 `script_failed`。 */
  readonly scriptError: StrategyDeploymentScriptError | null;
}

export interface StrategyDeploymentApprovalCard {
  readonly toolCallId: string;
  readonly approvalId: string;
  readonly card: StrategyDeploymentCard;
  /** 提出它的模型上下文读过第三方文本（闸理由码 `tainted_context`）。 */
  readonly readThirdPartyText: boolean;
  /** 污染来源（ADR-0292 §1）：卡上列「本次读过：…」；老服务端 / 没污染为空。 */
  readonly taintSources: readonly TaintSource[];
  /** 在场 skill（ADR-0307 §6.3）：卡上列「Skills in this run」，可点开看该版本只读正文；不可信项并入污染来源列表。没有 / 老服务端为空。 */
  readonly skillsInContext: readonly SkillInContext[];
  readonly status: StrategyDeploymentStatus;
  readonly outcome: StrategyDeploymentOutcome | null;
}

const FAILURE_CODES: readonly StrategyDeploymentFailureCode[] = [
  ...STRATEGY_DEPLOYMENT_FAILURE_CODES,
  "interrupted",
];

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const isCount = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const isCountOrNull = (value: unknown): value is number | null => value === null || isCount(value);
const isTally = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

/** 开实盘卡的回测样本偏少（SIGLA-2271）：旧卡没有，按 null 读；有就得合形状（坏了 → undefined，不出卡）。 */
function decodeSmallBacktest(value: unknown): StrategyDeploymentCard["smallBacktest"] | undefined {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) return undefined;
  const { days, tradeCount } = value;
  return isTally(days) && isTally(tradeCount) ? { days, tradeCount } : undefined;
}

/** 预览快照逐字段校验；形状不对 → null（不出卡）。 */
function decodeCard(value: unknown): StrategyDeploymentCard | null {
  if (!isRecord(value) || value["kind"] !== "strategy.deployment") return null;
  const { action, strategyId, strategyName, versionNumber, targetVersionNumber } = value;
  const { coin, interval, leverage, capital, maxDrawdownPct, deploymentId, status, equity } = value;
  if (!isOneOf(STRATEGY_DEPLOYMENT_ACTIONS, action) || !isOneOf(STRATEGY_INTERVALS, interval)) {
    return null;
  }
  if (!isText(strategyId) || !isText(strategyName) || !isText(coin) || !isText(capital)) {
    return null;
  }
  if (!isCount(versionNumber) || !isCount(leverage) || !isCountOrNull(targetVersionNumber))
    return null;
  if (!isNullableString(maxDrawdownPct) || !isNullableString(deploymentId)) return null;
  if (!isNullableString(equity) || !(status === null || isOneOf(["running", "paused"], status))) {
    return null;
  }
  // 实盘三个字段 SIGLA-2056 才加：旧卡没有，按模拟读；有就得合形状
  const { mode = "paper", position = null, confirmOnPhone = false } = value;
  if (!isOneOf(STRATEGY_DEPLOYMENT_MODES, mode) || typeof confirmOnPhone !== "boolean") return null;
  if (!(position === null || isOneOf(STRATEGY_STOP_POSITIONS, position))) return null;
  const smallBacktest = decodeSmallBacktest(value["smallBacktest"]);
  if (smallBacktest === undefined) return null;
  return {
    kind: "strategy.deployment",
    action,
    mode,
    position,
    confirmOnPhone,
    strategyId,
    strategyName,
    versionNumber,
    targetVersionNumber,
    coin,
    interval,
    leverage,
    capital,
    maxDrawdownPct,
    deploymentId,
    status,
    equity,
    smallBacktest,
  };
}

function scriptErrorOf(result: Readonly<Record<string, unknown>> | null) {
  const failure = result?.["failure"];
  if (result?.["error"] !== "script_failed" || !isRecord(failure)) return null;
  const { code, line, column } = failure;
  return isText(code) && isCountOrNull(line) && isCountOrNull(column)
    ? { code, line, column }
    : null;
}

function outcomeOf(call: ApprovalCallBase<unknown>): StrategyDeploymentOutcome | null {
  if (call.receipt === null) return null;
  const settled = approvalSettledOf(call.receipt, FAILURE_CODES);
  return {
    status: settled.status,
    ...(settled.failure === undefined ? {} : { failure: settled.failure }),
    scriptError: scriptErrorOf(settled.result),
  };
}

/** 意图只用来认「这是一张审批」：卡按预览渲染、批准后服务端执行它存的那份。 */
const anyIntent = (value: unknown) => (isRecord(value) ? value : null);

/** 一条 bot 消息里的部署确认卡（同一张审批整条线程只在第一次出卡），按消息里的先后。 */
export function strategyDeploymentApprovalsOf(
  message: UIMessage,
  thread: ApprovalThreadIndex,
): StrategyDeploymentApprovalCard[] {
  const cards = STRATEGY_DEPLOYMENT_TOOL_NAMES.flatMap((tool) =>
    approvalCallsOf(message, thread, tool, "persistent_change", anyIntent).flatMap(
      (call): StrategyDeploymentApprovalCard[] => {
        const card = decodeCard(call.preview);
        if (card === null) return [];
        const outcome = outcomeOf(call);
        return [
          {
            toolCallId: call.toolCallId,
            approvalId: call.approvalId,
            card,
            readThirdPartyText: call.readThirdPartyText,
            taintSources: call.taintSources,
            skillsInContext: call.skillsInContext,
            status: outcome?.status ?? "pending",
            outcome,
          },
        ];
      },
    ),
  );
  const order = message.parts.flatMap((part) =>
    "toolCallId" in part && typeof part.toolCallId === "string" ? [part.toolCallId] : [],
  );
  return cards.sort((a, b) => order.indexOf(a.toolCallId) - order.indexOf(b.toolCallId));
}
