// SocialDirectConversation DO SQLite schema 版本 5（ADR-0252 §3 / §4 / §22，SIGLA-2138）：消息请求的防垃圾事实。
// 服务端在 open 那一刻读齐跨用户事实（账户年龄 / 未处置举报数），把判据写成一条「可能是垃圾」标签存进会话元数据；
// 会话里的请求正文带链接时由 DO 自己加上 `link`（发送路径零 D1 读，验证见 `inboxUpdateFor`）。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const SCHEMA_V5_STATEMENTS: readonly string[] = [
  // 请求的垃圾判据：reported = 被多人举报（最强）、new_account = 新账户、link = 请求正文带链接；NULL = 不是垃圾。
  // 只描述「第一次开口的那条请求」，对方接受后不再影响会话分区。
  `ALTER TABLE channel_meta ADD COLUMN request_spam TEXT
CHECK (request_spam IS NULL OR request_spam IN ('reported','link','new_account'))`,
];
