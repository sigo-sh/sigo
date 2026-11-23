// SocialGroup DO SQLite schema 版本 27（SIG-251）：群消息加币种标签区间（ADR-0365 §6 / §8）。
// 与 `mentions_json` 同形：`[{ kind: "cashtag", start, end, symbol }]`，服务端只校验语法；
// 可空 = 这条消息没有币种标签。旧行保持 NULL，读路径按空数组处理（不迁数据）。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V27_STATEMENTS: readonly string[] = [
  "ALTER TABLE group_messages ADD COLUMN cashtags_json TEXT",
];
