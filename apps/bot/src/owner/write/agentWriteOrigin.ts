import type { SkillInContext, TaintSource } from "@sigla/agent-tooling";
import type { RunRepository } from "@sigla/bot/server";
import type { RoutineRepository } from "@sigla/routines/server";
import type { AgentWriteRequest } from "@sigla/trade-execution/server";

import { runWriteOriginClaims } from "./runWriteOriginClaims";

/** 写 tool 调用那一刻 harness 知道的事（模型入参碰不到）。 */
export interface AgentWriteCall {
  readonly botId: string;
  readonly runId: string | null;
  readonly source: "user" | "routine";
  readonly toolCallId: string;
  readonly taintSources: readonly TaintSource[];
  readonly skillsInContext: readonly SkillInContext[];
  readonly customEndpointContext: boolean;
  /** 同一轮并行、还没落盘的 tool 名（执行端来源标注，ADR-0260 §2）。 */
  readonly inFlightTools: readonly string[];
}

/**
 * 写意图的来源申报（ADR-0320 §2 D1 / D3，SIG-88）：bot 只报「收紧类事实」——入口、模型来源、污染、在场 skill、端点上下文、Routine 的
 * task 可信 / webhook 来件。放宽类（委托、档位、额度、kill switch、Routine 的交易授权）由交易执行环境自己读
 * （SIG-91：授权住 `te_routine_trade_grants`，bot 报什么都不能让没授权的 Routine 自动执行）。
 */
export function agentWriteOriginOf(
  stores: { readonly runs: RunRepository; readonly routines: RoutineRepository },
  call: AgentWriteCall,
): AgentWriteRequest["origin"] {
  const reader = runWriteOriginClaims(stores);
  const claims = {
    modelOrigin: reader.modelOrigin(call.runId),
    taintSources: call.taintSources,
    skillsInContext: call.skillsInContext,
    customEndpointContext: call.customEndpointContext,
    toolCalls: [
      ...(call.runId === null ? [] : reader.toolCalls(call.runId)),
      ...call.inFlightTools,
    ],
  };
  const routine = call.source === "routine" ? reader.routineRef(call.runId) : undefined;
  if (call.runId !== null && routine !== undefined) {
    return {
      type: "routine",
      botId: call.botId,
      // Routine 已删 = null：执行环境按「没开自动下单」转人审
      routineId: routine?.routineId ?? null,
      runId: call.runId,
      toolCallId: call.toolCallId,
      claims: {
        ...claims,
        taskUntrusted: reader.routineTaskUntrusted(call.runId),
        webhook: webhookClaimOf(reader.webhook(call.runId)),
      },
    };
  }
  // 用户来源；Run 已不在时模型来源读不到（null），闸按自定义端点转人审，不会因此闸内自动
  return {
    type: "user",
    entry: reader.entry(call.runId),
    botId: call.botId,
    runId: call.runId,
    toolCallId: call.toolCallId,
    claims,
  };
}

/** 来件只报闸读的三项与卡头要的收到时刻 / Routine 名（Run 上的来件记录还有别的字段，不出 bot）。 */
function webhookClaimOf(
  webhook: ReturnType<ReturnType<typeof runWriteOriginClaims>["webhook"]>,
): RoutineWebhookClaim | null {
  if (webhook === null) return null;
  const { action, ticker, price } = webhook.delivery.signal;
  return {
    delivery: {
      deliveryId: webhook.delivery.deliveryId,
      receivedAt: webhook.delivery.receivedAt,
      signal: {
        ...(action === undefined ? {} : { action }),
        ...(ticker === undefined ? {} : { ticker }),
        ...(price === undefined ? {} : { price }),
      },
    },
    routineName: webhook.routineName,
  };
}

type RoutineWebhookClaim = NonNullable<
  Extract<AgentWriteRequest["origin"], { readonly type: "routine" }>["claims"]["webhook"]
>;
