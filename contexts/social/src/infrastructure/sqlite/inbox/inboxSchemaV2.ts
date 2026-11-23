// SocialInbox DO SQLite schema 版本 2（ADR-0252 §3 / §4 / §23，SIGLA-2138）：待接受请求的「可能是垃圾」判据。
// 与 folder 同源：folder = spam 时这里写清是哪一条依据（被多人举报 / 带链接 / 新账户），客户端据此在请求卡上说原因。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const INBOX_SCHEMA_V2_STATEMENTS: readonly string[] = [
  `ALTER TABLE inbox_entries ADD COLUMN request_signal TEXT
CHECK (request_signal IS NULL OR request_signal IN ('reported','link','new_account'))`,
];
