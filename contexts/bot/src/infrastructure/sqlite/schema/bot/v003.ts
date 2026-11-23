/* eslint-disable no-restricted-syntax -- DDL 里的中文是 SQL 注释（沿用建表语句风格），不是用户可见文案（ADR-0059 管的是 UI 文案）。 */
/**
 * bot 命名空间 v3（SIG-256，ADR-0365 §8）：线程消息的编辑与撤回覆写。
 * 消息本体仍在 Think session（`cf_agents_session_*`），这里只按 message id 落覆写：编辑存新正文，撤回存墓碑时刻；
 * 读出时投影进消息（替换正文 / 清空内容并标记 removed），不改 session 存储。
 * 一条消息至多一行；撤回后正文置 NULL，墓碑不可再编辑。🔒 已发布版本只增不改：改 schema 追加 v004。
 * `body` 的 1–4000 上限与编辑时限的单一常量在 `domain/value-objects/threadOverrides.ts`
 * （`MESSAGE_EDIT_MAX_LENGTH` / `MESSAGE_EDIT_WINDOW_MS`）；SQL 里的数值与它保持一致，改上限要追加 v004。
 */
export const BOT_SCHEMA_V3_STATEMENTS: readonly string[] = [
  `CREATE TABLE bot_thread_overrides (
  bot_id TEXT NOT NULL REFERENCES bot_bots(bot_id) ON DELETE CASCADE,
  message_id TEXT NOT NULL,
  body TEXT CHECK (body IS NULL OR length(body) BETWEEN 1 AND 4000),  -- 编辑后的纯文字；撤回后置 NULL
  edited_at TEXT,
  removed_at TEXT,
  PRIMARY KEY (bot_id, message_id),
  CHECK (edited_at IS NOT NULL OR removed_at IS NOT NULL),
  CHECK (removed_at IS NULL OR body IS NULL)
) WITHOUT ROWID`,
];
/* eslint-enable no-restricted-syntax -- 与文件头的 disable 成对。 */
