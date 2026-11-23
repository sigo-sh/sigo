// SocialDirectConversation DO SQLite schema 版本 6（ADR-0252 §6 / §12，SIGLA-2141）：屏蔽与注销联动。
// 两者都是「按成员各自计」：A 屏蔽 B 只记 A 那一行，B 反向也屏蔽 A 时 A 解除不会把会话恢复可写；
// 任一方注销后会话只读（对另一名成员而言）。发送路径零 D1 读，事实由 Worker 在 open / 屏蔽时推进来。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const SCHEMA_V6_STATEMENTS: readonly string[] = [
  // 本成员屏蔽了对方（SOCIAL_DB user_blocks 的会话内镜像）；非空 = 本会话对该成员不可写，
  // 且对方的在线连接在屏蔽那一刻被断开。解除屏蔽只清本行，另一方向仍屏蔽时会话保持不可写。
  `ALTER TABLE members ADD COLUMN blocked_at TEXT`,
  // 本成员已注销（USER_DB users.deactivated_at 的会话内镜像）；非空 = 会话只读，对方看到「已注销用户」。
  // 注销不可逆，只写不清。
  `ALTER TABLE members ADD COLUMN deactivated_at TEXT`,
];
