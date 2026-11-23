// 私信 fan-out 的 outbox topic（ADR-0252 §13，ADR-0330 §2）：DO 在状态变更的同一事务里给每个收件人写一份「当前版本的全量快照」，
// 合并键 = 收件人（旧版无意义，收件箱按 version 幂等）；alarm 里 `drainOutbox` 经注入的 sink 逐个 RPC 到收件箱 DO。
import { defineTrustedOutboxTopic, enqueue } from "@sigla/durable-work";

import type { UserId } from "../../domain/social.types";
import type { ConversationInboxUpdate } from "../../domain/value-objects/dmProtocol";
import type { ChannelStorage } from "../../infrastructure/sqlite/sqlStorage";

export interface DmFanoutPayload {
  readonly recipientId: UserId;
  /** `conversationId` 由投递方补上（DO 名）。 */
  readonly update: ConversationInboxUpdate;
}

export const DM_FANOUT_TOPIC = defineTrustedOutboxTopic<DmFanoutPayload>("dm_fanout", {
  coalesceKey: (payload) => payload.recipientId,
});

export function enqueueDmFanout(
  storage: ChannelStorage,
  recipientId: UserId,
  update: ConversationInboxUpdate,
  nowMs: number,
): void {
  enqueue(storage.sql, DM_FANOUT_TOPIC, { recipientId, update }, { now: nowMs, trace: null });
}
