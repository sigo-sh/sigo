import { OUTBOX_SCHEMA_MIGRATION } from "@sigla/durable-work";

// SocialDirectConversation DO SQLite schema 版本 11（SIG-134，ADR-0330 §2）：私信 fan-out 迁到 `@sigla/durable-work` 的通用 outbox 表，
// 删手写的 `fanout_outbox`。DROP 前把未投的行搬进新表（SIG-52 review #6：testnet 有活数据）：每个收件人只搬最高 version 那一行
//（旧投递面本就只投最新一版，收件箱按 version 幂等），合并键 = 收件人，载荷 = `{ recipientId, update }`（原 payload_json 就是
// update）；attempts 取该收件人各行最大、下次尝试取最早。行 id = `v11-fanout:<收件人>`。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const SCHEMA_V11_STATEMENTS: readonly string[] = [
  ...OUTBOX_SCHEMA_MIGRATION,
  `INSERT INTO outbox (id, topic, coalesce_key, payload_json, trace_json, created_at, due_at, attempts)
  SELECT 'v11-fanout:' || f.recipient_id, 'dm_fanout', f.recipient_id,
    json_object('recipientId', f.recipient_id, 'update', json(f.payload_json)), NULL, f.created_at,
    (SELECT MIN(g.next_attempt_at) FROM fanout_outbox g WHERE g.recipient_id = f.recipient_id),
    (SELECT MAX(g.attempts) FROM fanout_outbox g WHERE g.recipient_id = f.recipient_id)
  FROM fanout_outbox f
  WHERE f.version = (SELECT MAX(h.version) FROM fanout_outbox h WHERE h.recipient_id = f.recipient_id)`,
  `DROP TABLE fanout_outbox`,
];
