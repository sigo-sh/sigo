-- phase: expand
-- SOCIAL_DB 基线（SIG-72 / ADR-0318 §4.5）：由旧迁移全量 apply 后的 schema + 种子行压成，旧历史已删。
-- 之后的迁移从 0002 起，首行必须是 phase 头（scripts/release/migration-phase.mjs 守）。

CREATE TABLE user_follows (
  follower_id TEXT NOT NULL,
  followee_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (follower_id, followee_id),
  CHECK (follower_id <> followee_id)
);
CREATE TABLE user_blocks (
  blocker_id TEXT NOT NULL,
  blocked_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE TABLE user_social_counters (
  user_id TEXT NOT NULL PRIMARY KEY,
  followers_count INTEGER NOT NULL DEFAULT 0 CHECK (followers_count >= 0),
  following_count INTEGER NOT NULL DEFAULT 0 CHECK (following_count >= 0),
  groups_owned_count INTEGER NOT NULL DEFAULT 0 CHECK (groups_owned_count >= 0)
);
CREATE TABLE social_notification_kinds (
  kind TEXT NOT NULL PRIMARY KEY,
  description TEXT NOT NULL
);
INSERT INTO social_notification_kinds VALUES('follow','Someone followed you');
INSERT INTO social_notification_kinds VALUES('mention','Someone mentioned you in a channel');
INSERT INTO social_notification_kinds VALUES('reply','Someone replied to your message');
INSERT INTO social_notification_kinds VALUES('dm','New direct message');
INSERT INTO social_notification_kinds VALUES('reaction','Someone reacted to your message');
INSERT INTO social_notification_kinds VALUES('group_invite','You were invited to a group');
INSERT INTO social_notification_kinds VALUES('group_join_request','Someone asked to join a group you manage');
INSERT INTO social_notification_kinds VALUES('group_join_approved','Your request to join a group was approved');
INSERT INTO social_notification_kinds VALUES('group_role_changed','Your role in a group changed');
INSERT INTO social_notification_kinds VALUES('report_result','Your report was reviewed');
INSERT INTO social_notification_kinds VALUES('appeal_result','Your appeal was reviewed');
CREATE TABLE social_notifications (
  user_id TEXT NOT NULL,
  notification_id TEXT NOT NULL,
  kind TEXT NOT NULL REFERENCES social_notification_kinds (kind),
  actor_id TEXT,
  group_id TEXT,
  channel_id TEXT,
  message_seq INTEGER CHECK (message_seq IS NULL OR message_seq >= 1),
  created_at TEXT NOT NULL,
  read_at TEXT, subject_id TEXT, outcome TEXT,
  PRIMARY KEY (user_id, notification_id)
);
CREATE TABLE social_settings (
  user_id TEXT NOT NULL PRIMARY KEY,
  -- everyone = 陌生人可发请求；following = 仅自己关注的人；nobody = 谁都不能发起（ADR-0252 §2）。
  dm_policy TEXT NOT NULL DEFAULT 'everyone'
    CHECK (dm_policy IN ('everyone','following','nobody')),
  -- 已读回执对等：0 = 自己关掉，同时看不到别人的已读（ADR-0252 §5）。
  read_receipts INTEGER NOT NULL DEFAULT 1 CHECK (read_receipts IN (0,1)),
  -- 推送预览：0 = 只显示「你有一条新私信」，不暴露发送者与正文（ADR-0252 §9）。
  dm_push_preview INTEGER NOT NULL DEFAULT 1 CHECK (dm_push_preview IN (0,1)),
  group_invite_policy TEXT NOT NULL DEFAULT 'everyone'
    CHECK (group_invite_policy IN ('everyone','following','nobody')),
  -- 首次使用私信前同意社区规则的时刻；NULL = 未同意。
  updated_at TEXT NOT NULL
, community_terms_accepted_at TEXT, community_terms_version INTEGER
  CHECK ((community_terms_version IS NULL) = (community_terms_accepted_at IS NULL)
    AND (community_terms_version IS NULL OR community_terms_version >= 1)), social_suspended_at TEXT, social_suspended_until TEXT
  CHECK (social_suspended_until IS NULL OR social_suspended_at IS NOT NULL));
CREATE TABLE direct_conversations (
  conversation_id TEXT NOT NULL PRIMARY KEY,
  user_lo TEXT NOT NULL,
  user_hi TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  CHECK (user_lo < user_hi),
  UNIQUE (user_lo, user_hi)
);
CREATE TABLE group_directory (
  group_id TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  origin TEXT NOT NULL CHECK (origin IN ('asset','outcome','user')),
  visibility TEXT NOT NULL CHECK (visibility IN ('public','private')),
  owner_id TEXT,
  member_count INTEGER NOT NULL DEFAULT 0 CHECK (member_count >= 0),
  created_at TEXT NOT NULL,
  last_active_at TEXT NOT NULL,
  archived_at TEXT,
  version INTEGER NOT NULL CHECK (version >= 1), group_key TEXT, official INTEGER NOT NULL DEFAULT 0 CHECK (official IN (0,1)), messages_24h INTEGER NOT NULL DEFAULT 0 CHECK (messages_24h >= 0), scam INTEGER NOT NULL DEFAULT 0 CHECK (scam IN (0,1)), impersonation INTEGER NOT NULL DEFAULT 0 CHECK (impersonation IN (0,1)), name_key TEXT NOT NULL DEFAULT '', symbol_key TEXT NOT NULL DEFAULT '', banned_at TEXT,
  CHECK (origin = 'user' OR visibility = 'public'),
  CHECK ((origin = 'user') = (owner_id IS NOT NULL))
);
CREATE TABLE group_memberships (
  user_id TEXT NOT NULL,
  group_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','admin','moderator','member')),
  joined_at TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1), timed_out_until TEXT, role_rank INTEGER GENERATED ALWAYS AS (
  CASE role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 WHEN 'moderator' THEN 2 ELSE 3 END
) VIRTUAL,
  PRIMARY KEY (user_id, group_id)
);
CREATE TABLE group_market_bindings (
  binding_id INTEGER PRIMARY KEY,
  market_ref TEXT NOT NULL,
  group_key TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('auto','operator')),
  bound_at TEXT NOT NULL,
  closed_at TEXT
);
CREATE TABLE auto_group_templates (
  kind TEXT NOT NULL CHECK (kind IN ('asset','outcome')),
  version INTEGER NOT NULL CHECK (version >= 1),
  body_json TEXT NOT NULL,
  created_at TEXT NOT NULL, created_by TEXT,
  PRIMARY KEY (kind, version)
);
INSERT INTO auto_group_templates VALUES('asset',1,'{"defaultChannelName":"general","staffChannelName":"staff","rules":"Welcome! This group is hosted by Sigla for everyone trading this asset.\n• Be respectful. No spam, shilling or pump calls.\n• Never share seed phrases or private keys. Sigla staff and group moderators will never DM you asking for funds or keys.\n• Nothing here is financial advice."}','2026-11-11T00:00:00.000Z',NULL);
INSERT INTO auto_group_templates VALUES('outcome',1,'{"defaultChannelName":"general","staffChannelName":"staff","rules":"Welcome! This group is hosted by Sigla for everyone following this outcome.\n• Be respectful. No spam or vote-buying.\n• Never share seed phrases or private keys. Sigla staff and group moderators will never DM you asking for funds or keys.\n• Nothing here is financial advice."}','2026-11-11T00:00:00.000Z',NULL);
CREATE TABLE IF NOT EXISTS "auto_groups" (
  group_key TEXT NOT NULL CHECK (group_key LIKE 'asset:%' OR group_key LIKE 'outcome:%'),
  group_id TEXT NOT NULL UNIQUE,
  template_kind TEXT NOT NULL CHECK (template_kind IN ('asset','outcome')),
  created_at TEXT NOT NULL,
  retired_at TEXT
, merged_into_group_id TEXT);
CREATE TABLE IF NOT EXISTS "content_reports" (
  report_id TEXT NOT NULL PRIMARY KEY,
  reporter_id TEXT NOT NULL,
  target_kind TEXT NOT NULL CHECK (target_kind IN ('dm_message','group_message','user','group')),
  target_user_id TEXT,
  target_group_id TEXT,
  target_channel_id TEXT,
  target_message_id TEXT,
  reason TEXT NOT NULL CHECK (reason IN ('spam','harassment','scam','illegal','impersonation','other')),
  detail TEXT CHECK (detail IS NULL OR length(detail) BETWEEN 1 AND 500),
  evidence_json TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','resolved','dismissed')),
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  resolved_by TEXT, claimed_by TEXT, claimed_at TEXT, group_handled_status TEXT
  CHECK (group_handled_status IS NULL OR group_handled_status IN ('resolved','dismissed')), group_handled_by TEXT, group_handled_at TEXT,
  CHECK (
    (target_kind = 'dm_message' AND target_user_id IS NOT NULL AND target_channel_id IS NOT NULL
      AND target_message_id IS NOT NULL AND target_group_id IS NULL AND evidence_json IS NOT NULL)
    OR (target_kind = 'group_message' AND target_user_id IS NOT NULL AND target_group_id IS NOT NULL
      AND target_channel_id IS NOT NULL AND target_message_id IS NOT NULL AND evidence_json IS NOT NULL)
    OR (target_kind = 'user' AND target_user_id IS NOT NULL AND target_channel_id IS NULL
      AND target_message_id IS NULL AND evidence_json IS NULL)
    OR (target_kind = 'group' AND target_group_id IS NOT NULL AND target_user_id IS NULL
      AND target_channel_id IS NULL AND target_message_id IS NULL AND evidence_json IS NULL)
  ),
  CHECK ((status = 'open') = (resolved_at IS NULL)),
  CHECK ((resolved_at IS NULL) = (resolved_by IS NULL))
);
CREATE TABLE group_invite_index (
  token TEXT NOT NULL PRIMARY KEY,
  group_id TEXT NOT NULL
);
CREATE TABLE content_dispositions (
  disposition_id TEXT NOT NULL PRIMARY KEY,
  report_id TEXT,
  source TEXT NOT NULL CHECK (source IN ('operator','group_staff','system')),
  review_scope TEXT NOT NULL CHECK (review_scope IN ('ops','group')),
  kind TEXT NOT NULL CHECK (kind IN (
    'message_remove','message_hold','member_timeout','member_kick','member_ban','social_suspend'
  )),
  target_user_id TEXT,
  target_group_id TEXT,
  target_channel_id TEXT,
  target_seq INTEGER CHECK (target_seq IS NULL OR target_seq >= 1),
  target_message_id TEXT,
  actor_id TEXT NOT NULL,
  actor_role TEXT,
  reason TEXT NOT NULL,
  detail TEXT,
  expires_at TEXT,
  evidence_json TEXT,
  appealable INTEGER NOT NULL DEFAULT 1 CHECK (appealable IN (0,1)),
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  revoked_by TEXT,
  false_positive INTEGER NOT NULL DEFAULT 0 CHECK (false_positive IN (0,1))
);
CREATE TABLE content_appeals (
  appeal_id TEXT NOT NULL PRIMARY KEY,
  disposition_id TEXT NOT NULL UNIQUE REFERENCES content_dispositions (disposition_id),
  appellant_id TEXT NOT NULL,
  review_scope TEXT NOT NULL CHECK (review_scope IN ('ops','group')),
  group_id TEXT,
  original_actor_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','accepted','rejected')),
  message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 1000),
  reviewer_id TEXT,
  decision_reason TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  sla_due_at TEXT NOT NULL,
  misjudged INTEGER NOT NULL DEFAULT 0 CHECK (misjudged IN (0,1)),
  CHECK ((status = 'open') = (decided_at IS NULL)),
  CHECK ((decided_at IS NULL) = (reviewer_id IS NULL))
);
CREATE TABLE platform_blocked_term_sets (
  version INTEGER NOT NULL PRIMARY KEY CHECK (version >= 1),
  entries_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);
INSERT INTO platform_blocked_term_sets VALUES(1,'[{"pattern":"seed\\s*phrase","sample":"send me your seed phrase"},{"pattern":"助记词|恢复词组|助記詞","sample":"把助记词发我"},{"pattern":"private\\s*key|privatekey","sample":"share your private key"},{"pattern":"私钥|私鑰","sample":"验证私钥"},{"pattern":"airdrop\\s*claim|claim\\s*(your\\s*)?airdrop","sample":"airdrop claim now"},{"pattern":"领取空投|空投领取","sample":"点击领取空投"},{"pattern":"support\\s*ticket","sample":"open a support ticket"},{"pattern":"工单.{0,6}(验证|处理)","sample":"工单需要验证"},{"pattern":"dm\\s*me","sample":"dm me for profit"},{"pattern":"私信我|私聊我|加我(微信|电报|telegram)","sample":"私信我领奖励"},{"pattern":"verify\\s*(your\\s*)?(wallet|account)","sample":"verify your wallet here"},{"pattern":"验证(你的)?(钱包|账户)|验证机器人","sample":"请验证你的钱包"},{"pattern":"double\\s*your","sample":"double your money"},{"pattern":"稳赚|保证盈利|保本保收益","sample":"稳赚不赔"}]','2026-11-12T00:00:00.000Z','system');
CREATE TABLE platform_link_allowlist_versions (
  version INTEGER NOT NULL PRIMARY KEY CHECK (version >= 1),
  hosts_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);
INSERT INTO platform_link_allowlist_versions VALUES(1,'["sigla.pro","hyperliquid.xyz","hyperliquid.gitbook.io","hypurrscan.io","etherscan.io","arbiscan.io","basescan.org","solscan.io","mempool.space"]','2026-11-12T00:00:00.000Z','system');
CREATE TABLE group_config_audit (
  audit_id TEXT NOT NULL PRIMARY KEY,
  action TEXT NOT NULL CHECK (action IN (
    'template_save', 'platform_terms_save', 'platform_links_save',
    'group_template_overrides', 'group_merge', 'group_move_bindings',
    'group_moderator', 'official_group_create'
  )),
  target TEXT NOT NULL,
  detail_json TEXT NOT NULL,
  operator_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE group_tombstones (
  group_id TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('asset','outcome','user')),
  visibility TEXT NOT NULL CHECK (visibility IN ('public','private')),
  group_key TEXT,
  owner_id TEXT,
  official INTEGER NOT NULL DEFAULT 0,
  scam INTEGER NOT NULL DEFAULT 0,
  impersonation INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  archived_at TEXT,
  banned_at TEXT,
  banned_by TEXT,
  deleted_at TEXT NOT NULL,
  -- 删除前为什么归档：dissolved = owner 解散，taken_down = 运营取缔，retention = 自动群归档满 1 年
  deleted_reason TEXT NOT NULL CHECK (deleted_reason IN ('dissolved','taken_down','retention')),
  audit_json TEXT NOT NULL
);
CREATE TABLE group_template_overrides (
  group_id TEXT NOT NULL,
  field TEXT NOT NULL,
  template_kind TEXT NOT NULL CHECK (template_kind IN ('asset','outcome')),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (group_id, field)
);
CREATE TRIGGER user_follows_not_blocked BEFORE INSERT ON user_follows
WHEN EXISTS (
  SELECT 1 FROM user_blocks
  WHERE (blocker_id = NEW.follower_id AND blocked_id = NEW.followee_id)
     OR (blocker_id = NEW.followee_id AND blocked_id = NEW.follower_id)
)
BEGIN
  SELECT RAISE(ABORT, 'user_follows: blocked in either direction');
END;
CREATE INDEX user_follows_followers_page
  ON user_follows (followee_id, created_at DESC, follower_id DESC);
CREATE INDEX user_follows_following_page
  ON user_follows (follower_id, created_at DESC, followee_id DESC);
CREATE INDEX user_blocks_blocked ON user_blocks (blocked_id);
CREATE INDEX social_notifications_expiry ON social_notifications (created_at);
CREATE INDEX social_notifications_by_user ON social_notifications (user_id, created_at DESC);
CREATE INDEX direct_conversations_by_hi ON direct_conversations (user_hi);
CREATE INDEX group_directory_by_owner ON group_directory (owner_id) WHERE owner_id IS NOT NULL;
CREATE INDEX group_memberships_by_group ON group_memberships (group_id);
CREATE UNIQUE INDEX group_market_bindings_active ON group_market_bindings (market_ref) WHERE closed_at IS NULL;
CREATE INDEX group_market_bindings_by_group ON group_market_bindings (group_key);
CREATE UNIQUE INDEX auto_groups_live_group_key ON auto_groups (group_key) WHERE retired_at IS NULL;
CREATE INDEX group_directory_discoverable ON group_directory (visibility)
  WHERE archived_at IS NULL;
CREATE INDEX group_directory_name_key ON group_directory (name_key)
  WHERE archived_at IS NULL;
CREATE INDEX group_directory_hot ON group_directory (origin, messages_24h DESC, member_count DESC)
  WHERE archived_at IS NULL;
CREATE INDEX content_reports_queue ON content_reports (status, created_at);
CREATE INDEX content_reports_against_user ON content_reports (status, target_user_id)
  WHERE target_user_id IS NOT NULL;
CREATE INDEX content_reports_group_queue ON content_reports (target_group_id, status, created_at)
  WHERE target_group_id IS NOT NULL;
CREATE UNIQUE INDEX content_reports_one_per_dm_message
  ON content_reports (reporter_id, target_channel_id, target_message_id)
  WHERE target_kind = 'dm_message';
CREATE UNIQUE INDEX content_reports_one_per_group_message
  ON content_reports (reporter_id, target_group_id, target_message_id)
  WHERE target_kind = 'group_message';
CREATE UNIQUE INDEX content_reports_one_per_user
  ON content_reports (reporter_id, target_user_id, COALESCE(target_group_id,''))
  WHERE target_kind = 'user';
CREATE UNIQUE INDEX content_reports_one_per_group
  ON content_reports (reporter_id, target_group_id)
  WHERE target_kind = 'group';
CREATE INDEX content_reports_claim ON content_reports (status, claimed_by)
  WHERE claimed_by IS NOT NULL;
CREATE INDEX content_dispositions_by_target_user
  ON content_dispositions (target_user_id, created_at DESC)
  WHERE target_user_id IS NOT NULL;
CREATE INDEX content_dispositions_by_report
  ON content_dispositions (report_id)
  WHERE report_id IS NOT NULL;
CREATE INDEX content_dispositions_by_group
  ON content_dispositions (target_group_id, created_at DESC)
  WHERE target_group_id IS NOT NULL;
CREATE INDEX content_appeals_ops_queue ON content_appeals (review_scope, status, created_at);
CREATE INDEX content_appeals_by_group ON content_appeals (group_id, status, created_at)
  WHERE group_id IS NOT NULL;
CREATE INDEX content_appeals_by_user ON content_appeals (appellant_id, created_at DESC);
CREATE INDEX group_directory_by_group_key ON group_directory (group_key)
  WHERE group_key IS NOT NULL;
CREATE INDEX group_config_audit_recent ON group_config_audit (created_at);
CREATE INDEX group_memberships_member_list ON group_memberships (group_id, role_rank, joined_at, user_id);
CREATE INDEX group_tombstones_key ON group_tombstones (group_key) WHERE group_key IS NOT NULL;
CREATE INDEX group_tombstones_deleted ON group_tombstones (deleted_at);
CREATE INDEX group_template_overrides_by_field ON group_template_overrides (template_kind, field);
