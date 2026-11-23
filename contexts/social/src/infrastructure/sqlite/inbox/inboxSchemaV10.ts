import { OUTBOX_SCHEMA_MIGRATION } from "@sigla/durable-work";

// SocialInbox DO SQLite schema 版本 10（SIG-131，ADR-0330 §3）：事务 outbox 表。私信 / 群推送意图与已读同步改在收件箱变更的
// 同一事务入表，由 DO alarm 投进 social 车道（不再在 applyInboxUpdate 之外直投 Queue）。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const INBOX_SCHEMA_V10_STATEMENTS: readonly string[] = [...OUTBOX_SCHEMA_MIGRATION];
