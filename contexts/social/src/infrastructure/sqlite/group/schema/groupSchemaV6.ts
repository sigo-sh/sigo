// SocialGroup DO SQLite schema 版本 6（PRD §D，SIGLA-2295）：群分享卡片——消息行挂私信同一套卡片快照
// （`card_kind` / `card_ref` / `card_payload_json`，形状与 `SocialDirectConversation` 的 messages 一致）。
// 卡片是快照、不是金融权威（ADR-0083）：载荷在发送那一刻冻结；坏载荷在写路径拒绝，不会进这张表。
// `ALTER TABLE ... ADD COLUMN` 加不了表级 CHECK，所以「kind = card ⇔ card_kind 非空」「撤回清卡片载荷」
// 由写路径（`postGroupMessage` / `unsendGroupMessage`）保证，读路径按空读兜旧行。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V6_STATEMENTS: readonly string[] = [
  `ALTER TABLE group_messages ADD COLUMN card_kind TEXT CHECK (card_kind IS NULL OR card_kind IN ('position','order','bot_run','strategy','market'))`,
  `ALTER TABLE group_messages ADD COLUMN card_ref TEXT`,
  `ALTER TABLE group_messages ADD COLUMN card_payload_json TEXT`,
];
