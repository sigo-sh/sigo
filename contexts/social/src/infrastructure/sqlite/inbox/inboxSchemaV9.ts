// SocialInbox DO SQLite schema 版本 9（SIGLA-2329）：群邀请行带群资料快照，Requests 分区不必回读群 DO 就能画
// 「Private group · 24 members · Invited by Leo」与群图标。都是邀请发出那一刻的快照，接受后由成员关系投影覆盖。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const INBOX_SCHEMA_V9_STATEMENTS: readonly string[] = [
  `ALTER TABLE inbox_group_entries ADD COLUMN invite_icon_url TEXT`,
  `ALTER TABLE inbox_group_entries ADD COLUMN invite_member_count INTEGER`,
  `ALTER TABLE inbox_group_entries ADD COLUMN invite_inviter_name TEXT`,
];
