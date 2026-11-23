// SocialGroup DO SQLite schema 版本 25（ADR-0280 §6、ADR-0282 §2，SIGLA-2346）：
//  * `group_platform_config.template_json`：自动群模板当前版本（`{version, body}`），与平台词表 / 白名单同一时机
//    （群连接时）注入；审核阈值与模板的链接白名单 / 屏蔽词按引用读它 + 本群覆盖，不再只认落地时的快照。
//    NULL = 还没注入过（读端退回落地快照）。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V25_STATEMENTS: readonly string[] = [
  `ALTER TABLE group_platform_config ADD COLUMN template_json TEXT`,
];
