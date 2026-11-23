-- phase: expand
-- NOTIFICATION_DB 基线（SIG-72 / ADR-0318 §4.5）：由旧迁移全量 apply 后的 schema + 种子行压成，旧历史已删。
-- 之后的迁移从 0002 起，首行必须是 phase 头（scripts/release/migration-phase.mjs 守）。
-- 旧历史在无 FK 的本地 replay 下会留一处悬空外键（push_delivery_tickets → push_deliveries_next），基线按 D1 实际语义改正。

CREATE TABLE push_devices (
  device_id TEXT PRIMARY KEY,
  installation_id TEXT NOT NULL UNIQUE,
  expo_token TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL CHECK (platform IN ('ios','android')),
  locale TEXT NOT NULL,
  disabled_at TEXT,                        -- Expo DeviceNotRegistered
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE push_kinds (
  kind TEXT PRIMARY KEY,
  description TEXT NOT NULL,
  created_at TEXT NOT NULL
);
INSERT INTO push_kinds VALUES('fills','成交提醒（NotificationStream 单条 WS，ADR-0174）','2026-11-02T00:00:00.000Z');
INSERT INTO push_kinds VALUES('bot','Bot 消息与 Routine 命中（apps/bot 投意图）','2026-11-02T00:00:00.000Z');
INSERT INTO push_kinds VALUES('sign','手机待签请求（ADR-0207 §2 / SIGLA-1701）','2026-11-02T00:00:00.000Z');
INSERT INTO push_kinds VALUES('strategy','模拟部署的开平仓 / 出错 / 自动暂停 / 自动停止（SIGLA-1879）','2026-11-02T00:00:00.000Z');
INSERT INTO push_kinds VALUES('social','社交（SIGLA-1922；发送逻辑另票）','2026-11-02T00:00:00.000Z');
INSERT INTO push_kinds VALUES('billing','订阅与计费（SIGLA-1923；发送逻辑另票）','2026-11-02T00:00:00.000Z');
INSERT INTO push_kinds VALUES('dm','私信新消息（ADR-0252 §9 / SIGLA-2143；默认开）','2026-11-09T00:00:00.000Z');
INSERT INTO push_kinds VALUES('dm_request','私信消息请求（ADR-0252 §9 / SIGLA-2143；默认关）','2026-11-09T00:00:00.000Z');
INSERT INTO push_kinds VALUES('group_mention','群里被 @（PRD §F / SIGLA-2293；默认开）','2026-11-11T00:00:00.000Z');
INSERT INTO push_kinds VALUES('group_reply','群里被回复（PRD §F / SIGLA-2293；默认开）','2026-11-11T00:00:00.000Z');
INSERT INTO push_kinds VALUES('group_digest','私密群全部消息摘要（ADR-0281 §6 / SIGLA-2307；默认开）','2026-11-12T00:00:00.000Z');
CREATE TABLE IF NOT EXISTS "push_subscriptions" (
  subscription_id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES push_devices(device_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL REFERENCES push_kinds(kind),
  management_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT,
  login_device_id TEXT,
  login_generation INTEGER
);
CREATE TABLE IF NOT EXISTS "push_deliveries" (
  intent_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL REFERENCES push_kinds(kind),
  payload_json TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','expired','failed')),
  created_at TEXT NOT NULL,
  attempted_at TEXT
);
CREATE TABLE IF NOT EXISTS "push_delivery_tickets" (
  intent_id TEXT NOT NULL REFERENCES push_deliveries(intent_id) ON DELETE CASCADE,
  device_id TEXT NOT NULL,
  expo_ticket_id TEXT,
  receipt_status TEXT CHECK (receipt_status IN ('ok','error')),
  receipt_error TEXT,
  checked_at TEXT,
  PRIMARY KEY (intent_id, device_id)
);
CREATE TRIGGER push_device_accounts_capacity BEFORE INSERT ON push_subscriptions
WHEN NEW.revoked_at IS NULL
AND NOT EXISTS (SELECT 1 FROM push_subscriptions WHERE revoked_at IS NULL AND device_id=NEW.device_id AND user_id=NEW.user_id)
AND (SELECT COUNT(DISTINCT user_id) FROM push_subscriptions WHERE revoked_at IS NULL AND device_id=NEW.device_id)>=10
BEGIN SELECT RAISE(ABORT, 'push device capacity'); END;
CREATE TRIGGER push_account_devices_capacity BEFORE INSERT ON push_subscriptions
WHEN NEW.revoked_at IS NULL
AND NOT EXISTS (SELECT 1 FROM push_subscriptions WHERE revoked_at IS NULL AND user_id=NEW.user_id AND device_id=NEW.device_id)
AND (SELECT COUNT(DISTINCT s.device_id) FROM push_subscriptions s JOIN push_devices d ON d.device_id=s.device_id
  WHERE s.revoked_at IS NULL AND d.disabled_at IS NULL AND s.user_id=NEW.user_id)>=10
BEGIN SELECT RAISE(ABORT, 'push account capacity'); END;
CREATE TRIGGER push_fills_capacity BEFORE INSERT ON push_subscriptions
WHEN NEW.revoked_at IS NULL AND NEW.kind='fills'
AND NOT EXISTS (SELECT 1 FROM push_subscriptions s JOIN push_devices d ON d.device_id=s.device_id
  WHERE s.revoked_at IS NULL AND d.disabled_at IS NULL AND s.kind='fills' AND s.user_id=NEW.user_id)
AND (SELECT COUNT(DISTINCT s.user_id) FROM push_subscriptions s JOIN push_devices d ON d.device_id=s.device_id
  WHERE s.revoked_at IS NULL AND d.disabled_at IS NULL AND s.kind='fills')>=5
BEGIN SELECT RAISE(ABORT, 'push fills capacity'); END;
CREATE UNIQUE INDEX push_subscription_active ON push_subscriptions(device_id, user_id, kind) WHERE revoked_at IS NULL;
CREATE INDEX push_subscription_user ON push_subscriptions(user_id) WHERE revoked_at IS NULL;
CREATE INDEX push_deliveries_outbox ON push_deliveries(status, created_at);
