// 私信 fan-out outbox 的同步探针（测试用）：单测与内存假 DO 在同步路径里读 / 消费 `@sigla/durable-work` 的 outbox 行，
// 不走 async 的 `drainOutbox`。生产投递一律经 `drainOutbox` + `perEnvelopeSink`（ADR-0330 §2）。
import { DM_FANOUT_TOPIC, type DmFanoutPayload } from "../application/dm/fanoutOutbox";
import type { UserId } from "../domain/social.types";
import type { ConversationInboxUpdate } from "../domain/value-objects/dmProtocol";
import type { ChannelStorage, SqlRow } from "../infrastructure/sqlite/sqlStorage";

export interface DueDmFanout {
  readonly recipientId: UserId;
  readonly update: ConversationInboxUpdate;
  readonly attempts: number;
}

interface Row extends SqlRow {
  readonly payload_json: string;
  readonly attempts: number;
}

/** 到期的 fan-out（每个收件人至多一行：合并键 = 收件人），`conversationId` 补成 DO 名。 */
export function dueDmFanouts(
  storage: ChannelStorage,
  conversationId: string,
  nowMs: number,
): DueDmFanout[] {
  return storage.sql
    .exec<Row>(
      "SELECT payload_json, attempts FROM outbox WHERE topic = ? AND dead_at IS NULL AND due_at <= ? ORDER BY due_at, rowid",
      DM_FANOUT_TOPIC.name,
      nowMs,
    )
    .toArray()
    .map((row) => {
      const payload = JSON.parse(row.payload_json) as DmFanoutPayload;
      return {
        recipientId: payload.recipientId,
        update: { ...payload.update, conversationId },
        attempts: row.attempts,
      };
    });
}

export function ackDmFanout(storage: ChannelStorage, recipientId: UserId): void {
  storage.sql.exec(
    "DELETE FROM outbox WHERE topic = ? AND coalesce_key = ?",
    DM_FANOUT_TOPIC.name,
    recipientId,
  );
}

/** 失败：attempts + 1，退避 1 秒起翻倍（探针不抖动，取确定值）。 */
export function failDmFanout(storage: ChannelStorage, recipientId: UserId, nowMs: number): void {
  const [row] = storage.sql
    .exec<{ attempts: number }>(
      "SELECT attempts FROM outbox WHERE topic = ? AND coalesce_key = ?",
      DM_FANOUT_TOPIC.name,
      recipientId,
    )
    .toArray();
  if (row === undefined) return;
  const attempts = row.attempts + 1;
  storage.sql.exec(
    "UPDATE outbox SET attempts = ?, due_at = ? WHERE topic = ? AND coalesce_key = ?",
    attempts,
    nowMs + 1_000 * 2 ** (attempts - 1),
    DM_FANOUT_TOPIC.name,
    recipientId,
  );
}
