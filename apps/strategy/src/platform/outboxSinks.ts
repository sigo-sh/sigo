import { defineOutboxTopic, routedQueueSink, type SinkRegistry } from "@sigla/durable-work";
import { pushLaneOfPayload, StrategyPushIntentSchema } from "@sigla/notifications/contract";

import type { Env } from "../bindings";

// StrategyOwner 的 outbox topic 与 sink 装配（ADR-0330 §2 §5）：🔒 本壳唯一许直投 Queue 的文件——别处只 `enqueue`，
// 由 alarm 里的 `drainOutbox` 经这里的 sink 投出。推送按 `pushLaneOf` 选车道（ADR-0330 §4），不自己判断。

/** 部署推送意图（`StrategyPushIntent`，apps/server 按 `strategy` 订阅发）。 */
export const STRATEGY_PUSH_TOPIC = defineOutboxTopic("strategy_push", StrategyPushIntentSchema);

export function strategyOutboxSinks(
  env: Pick<Env, "PUSH_TXN_QUEUE" | "PUSH_SOCIAL_QUEUE">,
): SinkRegistry {
  const lanes = { txn: env.PUSH_TXN_QUEUE, social: env.PUSH_SOCIAL_QUEUE };
  return {
    [STRATEGY_PUSH_TOPIC.name]: routedQueueSink(
      (envelope) => lanes[pushLaneOfPayload(envelope.payload)],
    ),
  };
}
