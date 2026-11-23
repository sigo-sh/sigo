// SocialGroup DO SQLite schema 版本 16（ADR-0278 §7 / ADR-0281 §6，SIGLA-2307）：私密群进群路径与 `all` 摘要。
//  * `group_profile.approval_required`：私密群「需要审批」开关（公开群恒 0，写路径拒绝）；
//  * `group_invite_links`：邀请链接（过期、次数、撤销），token 全局随机、只住群 DO；
//  * `group_join_requests`：开审批时链接进群生成的申请，moderator 及以上在管理面板处置；
//  * `group_invitations`：成员邀请指定用户，接受才入群；同一用户同时只有一条 pending；
//  * `group_all_subscribers`：私密群选了 `all` 的成员镜像（收件箱 DO 经 RPC 写回来）；
//  * `group_digest_queue`：按人合并的 60 秒摘要队列——每人每群一行，窗口到期后投给其收件箱 DO。
// 🔒 只增不改（ADR-0188 §2.7）：已发布版本一个字都不许动，apps/server 的 doMigrations 快照闸守。

export const GROUP_SCHEMA_V16_STATEMENTS: readonly string[] = [
  `ALTER TABLE group_profile ADD COLUMN approval_required INTEGER NOT NULL DEFAULT 0 CHECK (approval_required IN (0,1))`,
  // token = 32 字节随机数的 base32；max_uses / expires_at 为 NULL = 不限 / 不过期。
  `CREATE TABLE group_invite_links (
  token TEXT NOT NULL PRIMARY KEY,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT,
  max_uses INTEGER CHECK (max_uses IS NULL OR max_uses >= 1),
  uses INTEGER NOT NULL DEFAULT 0 CHECK (uses >= 0),
  revoked_at TEXT
)`,
  `CREATE INDEX group_invite_links_created ON group_invite_links (created_at DESC)`,
  // 同一用户同时只有一条 pending 申请：重复点链接幂等回同一行。
  `CREATE TABLE group_join_requests (
  request_id TEXT NOT NULL PRIMARY KEY,
  user_id TEXT NOT NULL,
  link_token TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected')),
  created_at TEXT NOT NULL,
  decided_by TEXT,
  decided_at TEXT
)`,
  `CREATE UNIQUE INDEX group_join_requests_one_pending ON group_join_requests (user_id) WHERE status = 'pending'`,
  `CREATE INDEX group_join_requests_pending ON group_join_requests (created_at) WHERE status = 'pending'`,
  // 邀请：同一收件人同时只有一条 pending；过期由读路径按 expires_at 判（不写回状态，避免闹钟噪音）。
  `CREATE TABLE group_invitations (
  invitation_id TEXT NOT NULL PRIMARY KEY,
  inviter_id TEXT NOT NULL,
  invitee_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','accepted','declined','revoked')),
  created_at TEXT NOT NULL,
  expires_at TEXT,
  decided_at TEXT
)`,
  `CREATE UNIQUE INDEX group_invitations_one_pending ON group_invitations (invitee_id) WHERE status = 'pending'`,
  `CREATE INDEX group_invitations_pending ON group_invitations (created_at) WHERE status = 'pending'`,
  // `all` 订阅镜像：收件箱 DO 是权威，这里只按它写；成员退出 / 通知级别变化时删行。
  `CREATE TABLE group_all_subscribers (
  user_id TEXT NOT NULL PRIMARY KEY,
  subscribed_at TEXT NOT NULL
)`,
  // 摘要队列：每人一行；窗口开始于第一条未发消息，60 秒后 alarm 投递。失败退避，不丢计数。
  `CREATE TABLE group_digest_queue (
  user_id TEXT NOT NULL PRIMARY KEY,
  window_started_at INTEGER NOT NULL,
  message_count INTEGER NOT NULL DEFAULT 0 CHECK (message_count >= 0),
  last_message_id TEXT NOT NULL,
  last_channel_id TEXT NOT NULL,
  last_seq INTEGER NOT NULL CHECK (last_seq >= 1),
  last_at TEXT NOT NULL,
  preview TEXT,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at INTEGER NOT NULL
)`,
  `CREATE INDEX group_digest_queue_due ON group_digest_queue (next_attempt_at)`,
];
