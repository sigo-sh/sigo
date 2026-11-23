import { defineOutboxTopic, routedQueueSink, type SinkRegistry } from "@sigla/durable-work";
import { BotPushIntentSchema, pushLaneOfPayload } from "@sigla/notifications/contract";

import type { Env } from "../bindings";

// BotOwner 的 outbox topic 与 sink 装配（ADR-0330 §2 §5，SIG-131）：🔒 本壳唯一许直投 Queue 的文件——别处只 `enqueue`，
// 由 DO 的 outbox 节拍（`drainPushOutbox` schedule）经这里的 sink 投出。推送按 `pushLaneOf` 选车道（ADR-0330 §4）。

/** Bot 推送意图（`BotPushIntent`，apps/server 按 `bot` 订阅发）。 */
export const BOT_PUSH_TOPIC = defineOutboxTopic("bot_push", BotPushIntentSchema);

export function botOutboxSinks(
  env: Pick<Env, "PUSH_TXN_QUEUE" | "PUSH_SOCIAL_QUEUE">,
): SinkRegistry {
  const lanes = { txn: env.PUSH_TXN_QUEUE, social: env.PUSH_SOCIAL_QUEUE };
  return {
    [BOT_PUSH_TOPIC.name]: routedQueueSink(
      (envelope) => lanes[pushLaneOfPayload(envelope.payload)],
    ),
  };
}
