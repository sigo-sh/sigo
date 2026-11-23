// 群 DO 投影 outbox 的同步探针（测试用）：单测读 `@sigla/durable-work` outbox 里的待投投影，并按目标「投完」。
// 生产投递一律经 `drainOutbox` + `perEnvelopeSink`（ADR-0330 §2）。
import {
  GROUP_PROJECTION_TOPIC,
  type GroupProjection,
} from "../application/group/groupProjectionOutbox";
import type { ChannelStorage, SqlRow } from "../infrastructure/sqlite/sqlStorage";

export interface DueGroupProjection {
  readonly target: string;
  readonly projection: GroupProjection;
}

interface Row extends SqlRow {
  readonly coalesce_key: string;
  readonly payload_json: string;
}

export function dueGroupProjections(storage: ChannelStorage, nowMs: number): DueGroupProjection[] {
  return storage.sql
    .exec<Row>(
      "SELECT coalesce_key, payload_json FROM outbox WHERE topic = ? AND dead_at IS NULL AND due_at <= ? ORDER BY due_at, rowid",
      GROUP_PROJECTION_TOPIC.name,
      nowMs,
    )
    .toArray()
    .map((row) => ({
      target: row.coalesce_key,
      projection: JSON.parse(row.payload_json) as GroupProjection,
    }));
}

export function ackGroupProjection(storage: ChannelStorage, target: string): void {
  storage.sql.exec(
    "DELETE FROM outbox WHERE topic = ? AND coalesce_key = ?",
    GROUP_PROJECTION_TOPIC.name,
    target,
  );
}
