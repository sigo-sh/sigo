// SocialGroup DO SQLite schema 版本 10（ADR-0280 §5，SIGLA-2300）：自动群对账与保留期删除。
//  * `group_profile.untradable_since`：首次观测到「全部绑定市场不可交易」的时刻（asset 下架宽限 / outcome 赛后期起点）。
//    由对账 RPC 在群 DO 的事务里写；null = 此刻有可交易市场或还没观测过。
//  * `group_profile.purge_requested`：保留期满、已开始删除（先给成员投递收件箱移除，投递完闹钟清空存储）。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V10_STATEMENTS: readonly string[] = [
  `ALTER TABLE group_profile ADD COLUMN untradable_since TEXT`,
  `ALTER TABLE group_profile ADD COLUMN purge_requested INTEGER NOT NULL DEFAULT 0 CHECK (purge_requested IN (0,1))`,
];
