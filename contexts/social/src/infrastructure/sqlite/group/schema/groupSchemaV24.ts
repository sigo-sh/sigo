// SocialGroup DO SQLite schema 版本 24（ADR-0283 §5 §7，SIGLA-2345）：
//  * `group_members.social_suspended_until`：社交撤权到期时刻的成员行镜像（NULL = 无期限）；发送路径按时刻惰性比较，
//    到期即恢复，不占 alarm（ADR-0279 §5「单 alarm 约束」）；
//  * `group_governance_audit.change_json`：运营动作改了什么（挂 / 摘哪个标识、任命 / 撤销成什么角色、覆盖哪个字段从多少到多少），
//    让运营台审计能写出「Added label Scam」「Appointed moderator」这类动作名；`detail` 仍是操作人的备注。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V24_STATEMENTS: readonly string[] = [
  `ALTER TABLE group_members ADD COLUMN social_suspended_until TEXT`,
  `ALTER TABLE group_governance_audit ADD COLUMN change_json TEXT`,
];
