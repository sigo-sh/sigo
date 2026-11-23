// SocialInbox DO SQLite schema 版本 6（ADR-0281 §3 / §8，SIGLA-2290）：群条目、按频道的已读游标与群事件日志。
// 群条目的权威是群 DO（成员关系）与本人（已读 / 置顶 / 通知级别）；这里的行都可由这两侧重建。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const INBOX_SCHEMA_V6_STATEMENTS: readonly string[] = [
  // 每群一行（ADR-0281 §1：一个群在列表里一个条目，不是每频道一行）。
  // version = 群 DO 的投影版本（按 (groupId, version) 幂等，只收更大的）；rev = 收件箱事件日志头。
  `CREATE TABLE inbox_group_entries (
  group_id TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  role TEXT NOT NULL CHECK (role IN ('owner','admin','moderator','member')),
  visibility TEXT NOT NULL CHECK (visibility IN ('public','private')),
  joined_at TEXT NOT NULL,
  archived_at TEXT,
  notify TEXT NOT NULL DEFAULT 'mentions' CHECK (notify IN ('all','mentions','none')),
  pinned_at TEXT,
  last_read_at TEXT,
  version INTEGER NOT NULL CHECK (version >= 1),
  rev INTEGER NOT NULL CHECK (rev >= 0)
)`,
  `CREATE INDEX inbox_group_entries_pinned ON inbox_group_entries (pinned_at) WHERE pinned_at IS NOT NULL`,
  // 按（群, 频道）的已读游标，只前进（ADR-0281 §3）。加入时从当时各频道 head 起，加入后新建的频道缺省 0。
  `CREATE TABLE inbox_group_reads (
  group_id TEXT NOT NULL REFERENCES inbox_group_entries (group_id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL,
  read_seq INTEGER NOT NULL DEFAULT 0 CHECK (read_seq >= 0),
  PRIMARY KEY (group_id, channel_id)
)`,
  // 群条目变更日志：与 inbox_log 共用 inbox_meta 的 rev 空间（两壳只认一个游标），按 rev 续传。
  // entry_json = 群条目全量快照；null = 已退出 / 被移出（客户端删行）。
  `CREATE TABLE inbox_group_log (
  rev INTEGER PRIMARY KEY CHECK (rev >= 1),
  group_id TEXT NOT NULL,
  entry_json TEXT,
  at INTEGER NOT NULL
)`,
  `CREATE INDEX inbox_group_log_at ON inbox_group_log (at)`,
];
