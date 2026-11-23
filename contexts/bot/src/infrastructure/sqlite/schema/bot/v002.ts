/* eslint-disable no-restricted-syntax -- DDL 里的中文是 SQL 注释（沿用建表语句风格），不是用户可见文案（ADR-0059 管的是 UI 文案）。 */
/**
 * bot 命名空间 v2（SIG-250，ADR-0365 §8）：线程里的回复引用与表情回应。表 / 索引一律 `bot_` 前缀（runner 装配期断言）。
 * - `bot_thread_replies`：一条用户消息引用了线程里的哪一条。被引用内容按发送时快照存（摘录 + 不可信包装的 nonce），
 *   目标之后搬进冷归档 / 被压缩也不改；投影时挂回 `metadata.replyTo`，模型上下文按快照注入。
 * - `bot_thread_reactions`：所有者对某条消息的表情回应（一人一种一行，单所有者 DO 里 `mine` 恒真）。
 * 🔒 已发布版本只增不改：改 schema 追加 v003。
 */
export const BOT_SCHEMA_V2_STATEMENTS: readonly string[] = [
  `CREATE TABLE bot_thread_replies (
  bot_id TEXT NOT NULL REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  message_id TEXT NOT NULL,                -- 回复方（用户消息）
  reply_to_message_id TEXT NOT NULL,       -- 被引用的消息
  author TEXT NOT NULL CHECK (author IN ('bot','human')),
  excerpt TEXT NOT NULL CHECK (length(excerpt) <= 500),  -- 发送时快照：折叠空白的纯文字，最多 500 字符
  nonce TEXT NOT NULL,                     -- untrusted 包装的稳定分隔标记（每次投影不变，前缀命中缓存）
  created_at TEXT NOT NULL,
  PRIMARY KEY (bot_id, message_id)
) WITHOUT ROWID`,
  `CREATE TABLE bot_thread_reactions (
  bot_id TEXT NOT NULL REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  message_id TEXT NOT NULL,
  emoji TEXT NOT NULL CHECK (length(emoji) BETWEEN 1 AND 64),
  created_at TEXT NOT NULL,
  PRIMARY KEY (bot_id, message_id, emoji)
) WITHOUT ROWID`,
];
/* eslint-enable no-restricted-syntax -- 与文件头的 disable 成对。 */
