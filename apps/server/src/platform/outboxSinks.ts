import { z } from "zod";

import {
  defineOutboxTopic,
  drainOutbox,
  routedQueueSink,
  type DeadRow,
  type DurableSql,
  type QueueProducer,
  type SinkRegistry,
} from "@sigla/durable-work";
import {
  DmPushIntentSchema,
  DmReadSyncMessageSchema,
  FillPushIntentSchema,
  GroupDigestPushIntentSchema,
  GroupPushIntentSchema,
  pushLaneOfPayload,
  SignPushIntentSchema,
  type PushLane,
} from "@sigla/notifications/contract";
import { reportDeadLetter } from "@sigla/observability/cloudflare";

import type { Env } from "../bindings";

// 本壳各 DO 的 outbox topic 与 sink 装配（ADR-0330 §2 §5，SIG-131）：🔒 本壳唯一许直投 Queue 的文件——DO 里只在状态变更的
// 同一事务 `enqueue`，由各自 alarm 里的 `drainOutbox` 经这里的 sink 投出。推送按 `pushLaneOf` 选车道（ADR-0330 §4）。

/** fills 合并窗口到期的推送意图（NotificationStream）。 */
export const FILL_PUSH_TOPIC = defineOutboxTopic("fill_push", FillPushIntentSchema);
/** 手机待签推送意图（PhoneSignInbox）。 */
export const SIGN_PUSH_TOPIC = defineOutboxTopic("sign_push", SignPushIntentSchema);
/** 收件箱的私信 / 群推送意图与已读跨设备同步（SocialInbox）。 */
export const SOCIAL_PUSH_TOPIC = defineOutboxTopic(
  "social_push",
  z.union([
    DmPushIntentSchema,
    GroupPushIntentSchema,
    GroupDigestPushIntentSchema,
    DmReadSyncMessageSchema,
  ]),
);

type PushQueues = Pick<Env, "PUSH_TXN_QUEUE" | "PUSH_SOCIAL_QUEUE">;

/** 车道 → Queue；该车道没绑（本地 / 关着推送的 env）= 抛错，行按 outbox 退避留着，不静默丢。 */
function laneQueue(env: PushQueues, lane: PushLane): QueueProducer {
  const queue = lane === "txn" ? env.PUSH_TXN_QUEUE : env.PUSH_SOCIAL_QUEUE;
  if (queue === undefined) throw new PushLaneUnbound(lane);
  return queue;
}

export function pushOutboxSinks(env: PushQueues): SinkRegistry {
  const sink = routedQueueSink((envelope) => laneQueue(env, pushLaneOfPayload(envelope.payload)));
  return {
    [FILL_PUSH_TOPIC.name]: sink,
    [SIGN_PUSH_TOPIC.name]: sink,
    [SOCIAL_PUSH_TOPIC.name]: sink,
  };
}

/**
 * 本壳 DO 的推送 outbox 投一拍（alarm 里调）：回最早的下次到期时刻，交给 alarm 合成。dead 行只记 topic 与异常类名，
 * 不记载荷（ADR-0330 §2）；同时上报 Sentry（SIG-56）。
 */
export async function drainPushOutbox(
  sql: DurableSql,
  sinks: SinkRegistry,
): Promise<number | null> {
  const { nextDueAt } = await drainOutbox({
    sql,
    sinks,
    now: () => Date.now(),
    onDead: ({ topic, attempts, errorClass }: DeadRow) => {
      console.error(JSON.stringify({ event: "push_outbox_dead", topic, attempts, errorClass }));
      reportDeadLetter("push_outbox_dead", { topic, attempts, errorClass });
    },
  });
  return nextDueAt;
}

export class PushLaneUnbound extends Error {
  constructor(lane: PushLane) {
    super(`push lane ${lane} has no queue binding`);
    this.name = "PushLaneUnbound";
  }
}
