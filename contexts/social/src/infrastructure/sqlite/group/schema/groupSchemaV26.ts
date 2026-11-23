import { OUTBOX_SCHEMA_MIGRATION } from "@sigla/durable-work";

// SocialGroup DO SQLite schema 版本 26（SIG-134，ADR-0330 §2）：投影与提及的手写 outbox 迁到 `@sigla/durable-work` 的通用 outbox 表，
// 删 `projection_outbox` / `mention_outbox`。DROP 前把未投的行原样搬进新表（SIG-52 review #6：testnet 有活数据）：
// - 投影：合并键 = 原 `target`（与 `groupProjectionTarget` 同一推导），载荷 = 原投影全文；
// - 提及：合并键 = `收件人:消息`，载荷 = `{ recipientId, delivery }`（原 payload_json 就是 delivery）；
// 行 id 按来源确定（一表一前缀，原主键唯一 ⇒ 不撞），attempts / 下次尝试时刻照搬（`next_attempt_at` → `due_at`，也当 `created_at`）。
// `group_digest_queue` 保留为 60 秒聚合窗口（不是外发队列；到期后搬进通用 outbox），`attempts` 列留着不再使用。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V26_STATEMENTS: readonly string[] = [
  ...OUTBOX_SCHEMA_MIGRATION,
  `INSERT INTO outbox (id, topic, coalesce_key, payload_json, trace_json, created_at, due_at, attempts)
  SELECT 'v26-projection:' || target, 'group_projection', target, payload_json, NULL,
    next_attempt_at, next_attempt_at, attempts
  FROM projection_outbox`,
  `INSERT INTO outbox (id, topic, coalesce_key, payload_json, trace_json, created_at, due_at, attempts)
  SELECT 'v26-mention:' || recipient_id || ':' || message_id, 'group_mention',
    recipient_id || ':' || message_id,
    json_object('recipientId', recipient_id, 'delivery', json(payload_json)), NULL,
    next_attempt_at, next_attempt_at, attempts
  FROM mention_outbox`,
  `DROP TABLE projection_outbox`,
  `DROP TABLE mention_outbox`,
];
