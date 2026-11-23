// SocialDirectConversation DO SQLite schema 版本 3（ADR-0252 §5 / §22，SIGLA-2136）：成员各自的已读回执开关镜像。
// 真源是 SOCIAL_DB `social_settings.read_receipts`，这里只存会话内的快照——会话 DO 判定「对方已读是否可见」时零 D1 读；
// open / 握手 / 改设置时由 Worker 推来。🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动。

export const SCHEMA_V3_STATEMENTS: readonly string[] = [
  // 已读回执默认开（ADR-0252 §5）；对等规则 = 双方都为 1 才互相可见，读取位置本身恒记。
  `ALTER TABLE members ADD COLUMN read_receipts INTEGER NOT NULL DEFAULT 1 CHECK (read_receipts IN (0,1))`,
];
