// SocialDirectConversation DO SQLite schema 版本 9（ADR-0283 §5 / ADR-0282 §5，SIGLA-2344）：私信消息的运营处置状态。
// `moderation` = visible | held | removed：运营从举报队列标待审 / 删除一条私信消息时只改这一列，正文与附件原样保留，
// 读路径按观看者折叠（removed 双方都看墓碑；held 作者看原文 + 标记、对方看「待审核」），申诉成立即改回 visible 恢复。
// 改这一列走 `messages_stamp_on_change` 触发器同一协议（先 bump head version、盖新版本），客户端经增量帧收到。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const SCHEMA_V9_STATEMENTS: readonly string[] = [
  `ALTER TABLE messages ADD COLUMN moderation TEXT NOT NULL DEFAULT 'visible' CHECK (moderation IN ('visible','held','removed'))`,
];
