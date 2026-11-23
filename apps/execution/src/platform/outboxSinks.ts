import { defineOutboxTopic, queueSink, type SinkRegistry } from "@sigla/durable-work";
import { ExecutionEventSchema, type ExecutionEvent } from "@sigla/trade-execution/server";

import type { Env } from "../bindings";

// ExecutionOwner 的 outbox topic 与 sink 装配（ADR-0330 §2 §5）：🔒 本壳唯一许直投 Queue 的文件——别处只 `enqueue`，由 alarm 里的
// `drainOutbox` 经这里的 sink 投出。

/** 交易执行环境投给 apps/bot 的事件（ADR-0320 §5）：审批变更 / 委托续期提醒。 */
export const EXECUTION_EVENTS_TOPIC = defineOutboxTopic("execution_events", ExecutionEventSchema);

/**
 * 投给 apps/strategy 的事件（SIG-90）：kill switch 拉下 / 解除。一条 Queue 只许一个消费者，bot 已占 `EXECUTION_EVENTS`，所以 strategy 另有
 * 一条；信封与事件形状同上，消费方只认自己关心的 `type`。
 */
export const EXECUTION_STRATEGY_EVENTS_TOPIC = defineOutboxTopic(
  "execution_strategy_events",
  ExecutionEventSchema,
);

/** 事件按种类选 topic：kill switch → strategy，其余 → bot。 */
export function topicOf(event: ExecutionEvent) {
  return event.type === "kill_switch.changed"
    ? EXECUTION_STRATEGY_EVENTS_TOPIC
    : EXECUTION_EVENTS_TOPIC;
}

export function executionOutboxSinks(
  env: Pick<Env, "EXECUTION_EVENTS" | "EXECUTION_STRATEGY_EVENTS">,
): SinkRegistry {
  return {
    [EXECUTION_EVENTS_TOPIC.name]: queueSink(env.EXECUTION_EVENTS),
    [EXECUTION_STRATEGY_EVENTS_TOPIC.name]: queueSink(env.EXECUTION_STRATEGY_EVENTS),
  };
}
